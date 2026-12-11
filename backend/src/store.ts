import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { parseAddress, type Credential, type CredentialType } from "./cardano/address.js";
import type { Block, TxPoint } from "./chain/types.js";
import type { Position } from "./sdk.js";

export type ClosedAs = "cancelled" | "repaid" | "claimed";
export type EventType = "created" | "cancelled" | "accepted" | "repaid" | "claimed";

export interface PositionRow {
  name: string;
  kind: "offer" | "active";
  closedAs: ClosedAs | null;
  closedAt: number | null;
  txHash: string;
  outputIndex: number;
  lenderAddress: string;
  lenderStake: Credential;
  principalPolicy: string;
  principalName: string;
  principalAmount: string;
  repayAmount: string;
  collateralLovelace: string;
  durationMs: number;
  expiresAt: number | null;
  borrowerAddress: string | null;
  reserveLovelace: string | null;
  repayFrom: number | null;
  defaultFrom: number | null;
  /** When the loan was accepted: the accept transaction's block time (null for an offer). */
  openedAt: number | null;
}

export interface EventRow {
  type: EventType;
  txHash: string;
  slot: number;
  time: number;
}

export interface Stats {
  offeredPrincipal: string;
  lockedLovelace: string;
  activeLoans: number;
  repaidLoans: number;
  defaultedLoans: number;
  uniqueLenders: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS positions (
  name TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('offer', 'active')),
  closed_as TEXT CHECK (closed_as IN ('cancelled', 'repaid', 'claimed')),
  closed_at INTEGER,
  tx_hash TEXT NOT NULL,
  output_index INTEGER NOT NULL,
  lender_address TEXT NOT NULL,
  lender_payment_hash TEXT,
  lender_stake_type TEXT NOT NULL,
  lender_stake_hash TEXT NOT NULL,
  principal_policy TEXT NOT NULL,
  principal_name TEXT NOT NULL,
  principal_amount TEXT NOT NULL,
  repay_amount TEXT NOT NULL,
  collateral_lovelace TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  expires_at INTEGER,
  borrower_address TEXT,
  borrower_payment_hash TEXT,
  borrower_stake_hash TEXT,
  reserve_lovelace TEXT,
  repay_from INTEGER,
  default_from INTEGER,
  opened_at INTEGER
);
CREATE INDEX IF NOT EXISTS positions_state ON positions (closed_as, kind, duration_ms);
CREATE INDEX IF NOT EXISTS positions_lender_pay ON positions (lender_payment_hash);
CREATE INDEX IF NOT EXISTS positions_lender_stake ON positions (lender_stake_hash);
CREATE INDEX IF NOT EXISTS positions_borrower_pay ON positions (borrower_payment_hash);
CREATE INDEX IF NOT EXISTS positions_borrower_stake ON positions (borrower_stake_hash);
CREATE TABLE IF NOT EXISTS events (
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  slot INTEGER NOT NULL,
  time INTEGER NOT NULL,
  PRIMARY KEY (name, type, tx_hash)
);
CREATE INDEX IF NOT EXISTS events_slot ON events (slot);
CREATE TABLE IF NOT EXISTS blocks (
  height INTEGER PRIMARY KEY,
  hash TEXT NOT NULL,
  slot INTEGER NOT NULL,
  time INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS epoch_yield (
  epoch INTEGER PRIMARY KEY,
  rewards TEXT NOT NULL,
  active_stake TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rewards (
  stake_hash TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  lovelace TEXT NOT NULL,
  PRIMARY KEY (stake_hash, epoch)
);
CREATE TABLE IF NOT EXISTS lender_stakes (
  type TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (type, hash)
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Bumped when SCHEMA changes: an older file is dropped and rebuilt from the chain. */
const SCHEMA_VERSION = "2";
const TABLES = [
  "positions",
  "events",
  "blocks",
  "epoch_yield",
  "rewards",
  "lender_stakes",
  "meta",
] as const;
/** Chain-derived tables: everything but `meta`, which says which chain and deployment they follow. */
const CHAIN_TABLES = TABLES.filter((t) => t !== "meta");

/** How many recent blocks are kept to find a fork point; the indexer searches all of them. */
export const KEPT_BLOCKS = 100;
type Row = Record<string, SQLInputValue>;

const str = (v: SQLInputValue | undefined) => (typeof v === "string" ? v : null);
const num = (v: SQLInputValue | undefined) =>
  typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null;

function toPositionRow(r: Row): PositionRow {
  return {
    name: str(r.name) ?? "",
    kind: r.kind === "active" ? "active" : "offer",
    closedAs: str(r.closed_as) as ClosedAs | null,
    closedAt: num(r.closed_at),
    txHash: str(r.tx_hash) ?? "",
    outputIndex: num(r.output_index) ?? 0,
    lenderAddress: str(r.lender_address) ?? "",
    lenderStake: {
      type: str(r.lender_stake_type) as CredentialType,
      hash: str(r.lender_stake_hash) ?? "",
    },
    principalPolicy: str(r.principal_policy) ?? "",
    principalName: str(r.principal_name) ?? "",
    principalAmount: str(r.principal_amount) ?? "0",
    repayAmount: str(r.repay_amount) ?? "0",
    collateralLovelace: str(r.collateral_lovelace) ?? "0",
    durationMs: num(r.duration_ms) ?? 0,
    expiresAt: num(r.expires_at),
    borrowerAddress: str(r.borrower_address),
    reserveLovelace: str(r.reserve_lovelace),
    repayFrom: num(r.repay_from),
    defaultFrom: num(r.default_from),
    openedAt: num(r.opened_at),
  };
}

/** SQLite persistence for the indexer and the API. Every API response reads from here. */
export class Store {
  private readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    if (this.meta("schema_version") !== SCHEMA_VERSION) {
      // An older layout: its rows can't be trusted, so start over (the chain is the source).
      for (const table of TABLES) this.db.exec(`DROP TABLE IF EXISTS ${table}`);
      this.db.exec(SCHEMA);
      this.setMeta("schema_version", SCHEMA_VERSION);
    }
  }

  // --- meta ---

  meta(key: string): string | null {
    return str(this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value);
  }

  setMeta(key: string, value: string | null): void {
    if (value === null) this.db.prepare("DELETE FROM meta WHERE key = ?").run(key);
    else this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, value);
  }

  /**
   * Ties the data to one deployment (IDX-6, IDX-7): when `identity` differs from the one stored,
   * every chain-derived row belongs to another deployment or chain and is cleared. True if it was.
   */
  bindDeployment(identity: string): boolean {
    const before = this.meta("deployment");
    if (before === identity) return false;
    this.transaction(() => {
      if (before !== null) this.clearChainData();
      this.setMeta("deployment", identity);
    });
    return before !== null;
  }

  /** Forgets everything read from the chain (a reset devnet or a fork deeper than KEPT_BLOCKS). */
  resetChainData(): void {
    this.transaction(() => {
      this.clearChainData();
    });
  }

  private clearChainData(): void {
    for (const table of CHAIN_TABLES) this.db.exec(`DELETE FROM ${table}`);
    this.setMeta("stake_cursor", null);
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  // --- blocks ---

  tip(): Block | null {
    return this.recentBlocks(1)[0] ?? null;
  }

  recentBlocks(limit: number): Block[] {
    const rows = this.db
      .prepare("SELECT height, hash, slot, time FROM blocks ORDER BY height DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      height: num(r.height) ?? 0,
      hash: str(r.hash) ?? "",
      slot: num(r.slot) ?? 0,
      time: num(r.time) ?? 0,
    }));
  }

  recordBlock(b: Block): void {
    this.db
      .prepare("INSERT OR REPLACE INTO blocks (height, hash, slot, time) VALUES (?, ?, ?, ?)")
      .run(b.height, b.hash, b.slot, b.time);
    this.db.prepare("DELETE FROM blocks WHERE height <= ?").run(b.height - KEPT_BLOCKS);
  }

  /**
   * Undoes everything after `slot` (a rollback). Positions whose every event is gone are deleted;
   * positions whose closing event is gone become live again, so the next scan reconciles them.
   */
  rollbackAfter(slot: number): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM events WHERE slot > ?").run(slot);
      this.db.prepare("DELETE FROM blocks WHERE slot > ?").run(slot);
      this.db.exec("DELETE FROM positions WHERE name NOT IN (SELECT name FROM events)");
      this.db.exec(`UPDATE positions SET closed_as = NULL, closed_at = NULL
        WHERE closed_as IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM events e WHERE e.name = positions.name AND e.type IN ('cancelled', 'repaid', 'claimed'))`);
      // The cursor may name an orphaned transaction; rescanning is safe because stakes are a set.
      this.setMeta("stake_cursor", null);
    });
  }

  // --- positions ---

  getPosition(name: string): PositionRow | null {
    const row = this.db.prepare("SELECT * FROM positions WHERE name = ?").get(name);
    return row ? toPositionRow(row) : null;
  }

  livePositions(): PositionRow[] {
    return this.db
      .prepare("SELECT * FROM positions WHERE closed_as IS NULL ORDER BY rowid")
      .all()
      .map(toPositionRow);
  }

  /**
   * Writes the live state of a position decoded from the chain. `openedAt` is the accept
   * transaction's time, for an active position (LC-08).
   */
  upsertLive(p: Position, openedAt: number | null = null): void {
    const t = p.terms;
    const lender = parseAddress(t.lenderAddress);
    const active = p.kind === "active" ? p : null;
    const borrower = active ? parseAddress(active.borrowerAddress) : null;
    this.db
      .prepare(
        `INSERT INTO positions (name, kind, closed_as, closed_at, tx_hash, output_index, lender_address,
           lender_payment_hash, lender_stake_type, lender_stake_hash, principal_policy, principal_name,
           principal_amount, repay_amount, collateral_lovelace, duration_ms, expires_at, borrower_address,
           borrower_payment_hash, borrower_stake_hash, reserve_lovelace, repay_from, default_from,
           opened_at)
         VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET kind = excluded.kind, closed_as = NULL, closed_at = NULL,
           tx_hash = excluded.tx_hash, output_index = excluded.output_index,
           lender_address = excluded.lender_address, lender_payment_hash = excluded.lender_payment_hash,
           lender_stake_type = excluded.lender_stake_type, lender_stake_hash = excluded.lender_stake_hash,
           principal_policy = excluded.principal_policy, principal_name = excluded.principal_name,
           principal_amount = excluded.principal_amount, repay_amount = excluded.repay_amount,
           collateral_lovelace = excluded.collateral_lovelace, duration_ms = excluded.duration_ms,
           expires_at = COALESCE(excluded.expires_at, positions.expires_at),
           borrower_address = excluded.borrower_address,
           borrower_payment_hash = excluded.borrower_payment_hash,
           borrower_stake_hash = excluded.borrower_stake_hash,
           reserve_lovelace = excluded.reserve_lovelace, repay_from = excluded.repay_from,
           default_from = excluded.default_from,
           opened_at = COALESCE(excluded.opened_at, positions.opened_at)`,
      )
      .run(
        p.name,
        p.kind,
        p.utxo.txHash,
        p.utxo.outputIndex,
        t.lenderAddress,
        lender?.payment?.hash ?? null,
        t.lenderStake.type,
        t.lenderStake.hash,
        t.principal.policyId,
        t.principal.assetName,
        t.principalAmount.toString(),
        t.repayAmount.toString(),
        t.collateralLovelace.toString(),
        t.durationMs,
        p.kind === "offer" ? p.expiresAt : null,
        active?.borrowerAddress ?? null,
        borrower?.payment?.hash ?? null,
        borrower?.stake?.hash ?? null,
        active?.reserveLovelace.toString() ?? null,
        active?.repayFrom ?? null,
        active?.defaultFrom ?? null,
        active ? openedAt : null,
      );
  }

  closePosition(name: string, closedAs: ClosedAs, at: number): void {
    this.db
      .prepare("UPDATE positions SET closed_as = ?, closed_at = ? WHERE name = ?")
      .run(closedAs, at, name);
  }

  /** Open offers, optionally no longer than `maxDurationMs`, in creation order. */
  openOffers(maxDurationMs?: number): PositionRow[] {
    const sql =
      "SELECT * FROM positions WHERE closed_as IS NULL AND kind = 'offer'" +
      (maxDurationMs === undefined ? "" : " AND duration_ms <= ?") +
      " ORDER BY rowid";
    const stmt = this.db.prepare(sql);
    const rows = maxDurationMs === undefined ? stmt.all() : stmt.all(maxDurationMs);
    return rows.map(toPositionRow);
  }

  /** A lender's open offers by payment credential, expired ones included, so they can still cancel. */
  openOffersOf(paymentHash: string): PositionRow[] {
    return this.db
      .prepare(
        "SELECT * FROM positions WHERE closed_as IS NULL AND kind = 'offer' AND lender_payment_hash = ? ORDER BY rowid",
      )
      .all(paymentHash)
      .map(toPositionRow);
  }

  /** Loans (positions that were accepted) where a credential is the borrower's or the lender's. */
  loansFor(payment: string | null, stake: string | null) {
    const loans = "kind = 'active' AND (closed_as IS NULL OR closed_as IN ('repaid', 'claimed'))";
    const match = (pay: string, stk: string) =>
      this.db
        .prepare(
          `SELECT * FROM positions WHERE ${loans} AND (${pay} = ? OR ${stk} = ?) ORDER BY rowid`,
        )
        .all(payment ?? "\u0000", stake ?? "\u0000")
        .map(toPositionRow);
    return {
      asBorrower: match("borrower_payment_hash", "borrower_stake_hash"),
      asLender: match("lender_payment_hash", "lender_stake_hash"),
    };
  }

  /**
   * Every lender stake credential seen: in a position, or in a script output found by the stake
   * scan (IDX-1). The scan's table survives rollbacks, so a loan never becomes unfindable.
   */
  lenderStakes(): Credential[] {
    return this.db
      .prepare(
        `SELECT lender_stake_type AS type, lender_stake_hash AS hash FROM positions
         UNION SELECT type, hash FROM lender_stakes ORDER BY type, hash`,
      )
      .all()
      .map((r) => ({ type: str(r.type) as CredentialType, hash: str(r.hash) ?? "" }));
  }

  addLenderStakes(stakes: Credential[]): void {
    const stmt = this.db.prepare("INSERT OR IGNORE INTO lender_stakes (type, hash) VALUES (?, ?)");
    for (const s of stakes) stmt.run(s.type, s.hash);
  }

  /** Market totals; offers that expired by `now` can't be taken, so they are not counted as on offer. */
  stats(now: number = Number.MAX_SAFE_INTEGER): Stats {
    const sum = (rows: Row[], key: string) =>
      rows.reduce((acc, r) => acc + BigInt(str(r[key]) ?? "0"), 0n).toString();
    const offers = this.db
      .prepare(
        "SELECT principal_amount FROM positions WHERE closed_as IS NULL AND kind = 'offer'" +
          " AND (expires_at IS NULL OR expires_at > ?)",
      )
      .all(now);
    const active = this.db
      .prepare(
        "SELECT collateral_lovelace FROM positions WHERE closed_as IS NULL AND kind = 'active'",
      )
      .all();
    const count = (where: string) =>
      num(this.db.prepare(`SELECT COUNT(*) AS n FROM positions WHERE ${where}`).get()?.n) ?? 0;
    const lenders = this.db
      .prepare("SELECT COUNT(DISTINCT lender_address) AS n FROM positions")
      .get();
    return {
      offeredPrincipal: sum(offers, "principal_amount"),
      lockedLovelace: sum(active, "collateral_lovelace"),
      activeLoans: active.length,
      repaidLoans: count("closed_as = 'repaid'"),
      defaultedLoans: count("closed_as = 'claimed'"),
      uniqueLenders: num(lenders?.n) ?? 0,
    };
  }

  // --- events ---

  /** Every event names a real transaction (IDX-3): a guessed or empty hash is refused. */
  addEvent(name: string, type: EventType, at: TxPoint): void {
    if (!/^[0-9a-f]{64}$/.test(at.txHash)) throw new Error(`event ${type}: not a tx hash`);
    this.db
      .prepare(
        "INSERT OR IGNORE INTO events (name, type, tx_hash, slot, time) VALUES (?, ?, ?, ?, ?)",
      )
      .run(name, type, at.txHash, at.slot, at.time);
  }

  events(name: string): EventRow[] {
    return this.db
      .prepare("SELECT type, tx_hash, slot, time FROM events WHERE name = ? ORDER BY slot, rowid")
      .all(name)
      .map((r) => ({
        type: str(r.type) as EventType,
        txHash: str(r.tx_hash) ?? "",
        slot: num(r.slot) ?? 0,
        time: num(r.time) ?? 0,
      }));
  }

  // --- market data ---

  putEpochYields(rows: { epoch: number; rewards: bigint; activeStake: bigint }[]): void {
    const stmt = this.db.prepare(
      "INSERT OR REPLACE INTO epoch_yield (epoch, rewards, active_stake) VALUES (?, ?, ?)",
    );
    this.transaction(() => {
      for (const r of rows) stmt.run(r.epoch, r.rewards.toString(), r.activeStake.toString());
    });
  }

  epochYields(limit: number): { epoch: number; rewards: bigint; activeStake: bigint }[] {
    return this.db
      .prepare("SELECT epoch, rewards, active_stake FROM epoch_yield ORDER BY epoch DESC LIMIT ?")
      .all(limit)
      .map((r) => ({
        epoch: num(r.epoch) ?? 0,
        rewards: BigInt(str(r.rewards) ?? "0"),
        activeStake: BigInt(str(r.active_stake) ?? "0"),
      }))
      .reverse();
  }

  putRewards(stakeHash: string, rows: { epoch: number; lovelace: bigint }[]): void {
    const stmt = this.db.prepare(
      "INSERT OR REPLACE INTO rewards (stake_hash, epoch, lovelace) VALUES (?, ?, ?)",
    );
    this.transaction(() => {
      for (const r of rows) stmt.run(stakeHash, r.epoch, r.lovelace.toString());
    });
  }

  rewardsFor(stakeHash: string): { epoch: number; lovelace: bigint }[] {
    return this.db
      .prepare("SELECT epoch, lovelace FROM rewards WHERE stake_hash = ? ORDER BY epoch")
      .all(stakeHash)
      .map((r) => ({ epoch: num(r.epoch) ?? 0, lovelace: BigInt(str(r.lovelace) ?? "0") }));
  }
}
