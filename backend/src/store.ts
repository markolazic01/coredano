import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { parseAddress, type Credential, type CredentialType } from "./cardano/address.js";
import type { Block, PoolInfo, TxPoint } from "./chain/types.js";
import { fromJson, toJson, type Position, type ProtocolSettings } from "./domain.js";
import type { PriceState } from "./price/record.js";
import type { EventDetail, EventType } from "./transitions.js";

export type PositionState = "offer" | "active" | "ended" | "closed";

export interface PositionRow {
  id: string;
  state: PositionState;
  /** The last live UTxO's position, kept after Close so a closed position still has terms. */
  position: Position;
  /** Insertion order: the list cursor. */
  seq: number;
  /** When the indexer first saw the position: its Create, when the walk reached it. */
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
}

export interface EventRow {
  type: EventType;
  txHash: string;
  slot: number;
  time: number;
  cycle: number;
  detail: EventDetail;
}

export interface BorrowerTokenRow {
  unit: string;
  positionId: string;
  cycle: number;
}

export type Side = "lender" | "borrower";

export interface HolderRow {
  unit: string;
  positionId: string;
  side: Side;
  address: string;
  txHash: string | null;
}

export interface StakeAccountRow {
  positionId: string;
  stakeHash: string;
  rewardAddress: string;
  registered: boolean | null;
  pool: string | null;
  drep: string | null;
  withdrawable: bigint;
  updatedAt: number;
}

export interface WithdrawalRow {
  txHash: string;
  slot: number;
  time: number;
  lovelace: bigint;
  treasuryLovelace: bigint;
}

/** Everything a page of position views needs, read in five queries (QUALITY.md, Performance). */
export interface ViewData {
  events: Map<string, EventRow[]>;
  accounts: Map<string, StakeAccountRow>;
  /** Sum of rewards per stake script hash. */
  earned: Map<string, bigint>;
  /** Sum of withdrawals per stake script hash. */
  withdrawn: Map<string, bigint>;
  /** Holder address per token unit. */
  holders: Map<string, string>;
}

export interface Stats {
  offeredPrincipal: string;
  lockedLovelace: string;
  activeLoans: number;
  repaidLoans: number;
  defaultedLoans: number;
  treasuryLovelace: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS positions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('offer', 'active', 'ended', 'closed')),
  tx_hash TEXT NOT NULL,
  output_index INTEGER NOT NULL,
  position_json TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  principal_amount TEXT NOT NULL,
  ratio_bps INTEGER NOT NULL,
  term_ms INTEGER NOT NULL,
  end_kind TEXT NOT NULL,
  expires_at INTEGER,
  collateral_lovelace TEXT,
  rewards_to TEXT,
  stake_hash TEXT NOT NULL,
  reward_address TEXT NOT NULL,
  first_slot INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_slot INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_slot INTEGER,
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS positions_state ON positions (state, seq);
CREATE TABLE IF NOT EXISTS events (
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  slot INTEGER NOT NULL,
  time INTEGER NOT NULL,
  cycle INTEGER NOT NULL,
  detail_json TEXT NOT NULL,
  PRIMARY KEY (id, type, tx_hash)
);
CREATE INDEX IF NOT EXISTS events_slot ON events (slot);
CREATE INDEX IF NOT EXISTS events_type ON events (type);
CREATE TABLE IF NOT EXISTS borrower_tokens (
  unit TEXT PRIMARY KEY,
  position_id TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  slot INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS holders (
  unit TEXT PRIMARY KEY,
  position_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('lender', 'borrower')),
  address TEXT NOT NULL,
  payment_hash TEXT,
  tx_hash TEXT
);
CREATE INDEX IF NOT EXISTS holders_payment ON holders (payment_hash);
CREATE TABLE IF NOT EXISTS stake_accounts (
  position_id TEXT PRIMARY KEY,
  stake_hash TEXT NOT NULL,
  reward_address TEXT NOT NULL,
  registered INTEGER,
  pool TEXT,
  drep TEXT,
  withdrawable TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stake_rewards (
  stake_hash TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  lovelace TEXT NOT NULL,
  PRIMARY KEY (stake_hash, epoch)
);
CREATE TABLE IF NOT EXISTS withdrawals (
  stake_hash TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  slot INTEGER NOT NULL,
  time INTEGER NOT NULL,
  lovelace TEXT NOT NULL,
  treasury_lovelace TEXT NOT NULL,
  PRIMARY KEY (stake_hash, tx_hash)
);
CREATE INDEX IF NOT EXISTS withdrawals_slot ON withdrawals (slot);
CREATE TABLE IF NOT EXISTS snapshots (
  key TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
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
CREATE TABLE IF NOT EXISTS loan_stakes (
  type TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (type, hash)
);
CREATE TABLE IF NOT EXISTS pools (
  hex TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  ticker TEXT
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Bumped when SCHEMA changes: an older file is dropped and rebuilt from the chain. */
export const SCHEMA_VERSION = "3";
const TABLES = [
  "positions",
  "events",
  "borrower_tokens",
  "holders",
  "stake_accounts",
  "stake_rewards",
  "withdrawals",
  "snapshots",
  "blocks",
  "epoch_yield",
  "loan_stakes",
  "pools",
  "meta",
  // stage 1 tables, dropped on upgrade
  "rewards",
  "lender_stakes",
] as const;
/** Chain-derived tables: everything but `meta`, which says which chain and deployment they follow. */
const CHAIN_TABLES = TABLES.filter((t) => t !== "meta" && t !== "rewards" && t !== "lender_stakes");

/** How many recent blocks are kept to find a fork point; the indexer searches all of them. */
export const KEPT_BLOCKS = 100;
type Row = Record<string, SQLInputValue>;

const str = (v: SQLInputValue | undefined) => (typeof v === "string" ? v : null);
const num = (v: SQLInputValue | undefined) =>
  typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null;
const big = (v: SQLInputValue | undefined) => BigInt(str(v) ?? "0");

function toPositionRow(r: Row, position: Position): PositionRow {
  return {
    id: str(r.id) ?? "",
    state: (str(r.state) ?? "offer") as PositionState,
    position,
    seq: num(r.seq) ?? 0,
    createdAt: num(r.created_at) ?? 0,
    updatedAt: num(r.updated_at) ?? 0,
    closedAt: num(r.closed_at),
  };
}

/** SQLite persistence for the indexer and the API. Every API response reads from here. */
export class Store {
  private readonly db: DatabaseSync;
  /**
   * Parsed positions by id, kept while their stored JSON is unchanged: parsing is most of the
   * cost of a list (QUALITY.md, Performance). Callers treat positions as read-only.
   */
  private readonly parsed = new Map<string, { json: string; position: Position }>();
  /** Read results kept until the next write (SQLite's total_changes() moves on every write). */
  private readCache: { version: number; entries: Map<string, unknown> } = {
    version: -1,
    entries: new Map(),
  };

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    if (this.meta("schema_version") !== SCHEMA_VERSION) {
      // An older layout: its rows can't be trusted, so start over (the chain is the source).
      for (const table of TABLES) this.db.exec(`DROP TABLE IF EXISTS ${table}`);
      this.db.exec(SCHEMA);
      this.setMeta("schema_version", SCHEMA_VERSION);
    }
    this.db.exec(SCHEMA);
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
    this.parsed.clear();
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

  private depth = 0;

  /** Runs `fn` in one SQLite transaction; nested calls join the outer one. */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec("BEGIN");
    this.depth++;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    } finally {
      this.depth--;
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
   * Undoes everything after `slot` (a rollback). Positions first seen after it are deleted;
   * positions closed after it are live again; the next scan reconciles the rest from the chain.
   */
  rollbackAfter(slot: number): void {
    this.transaction(() => {
      for (const table of ["events", "blocks", "withdrawals", "borrower_tokens"]) {
        this.db.prepare(`DELETE FROM ${table} WHERE slot > ?`).run(slot);
      }
      this.db.prepare("DELETE FROM positions WHERE first_slot > ?").run(slot);
      const reopened = this.db
        .prepare("SELECT id, position_json FROM positions WHERE closed_slot > ?")
        .all(slot);
      for (const r of reopened) {
        const p = fromJson(str(r.position_json) ?? "{}") as Position;
        this.db
          .prepare(
            "UPDATE positions SET state = ?, closed_slot = NULL, closed_at = NULL WHERE id = ?",
          )
          .run(p.datum.state, str(r.id));
      }
      // The cursor may name an orphaned transaction; rescanning is safe because stakes are a set.
      this.setMeta("stake_cursor", null);
    });
  }

  // --- positions ---

  private toRow(r: Row): PositionRow {
    const id = str(r.id) ?? "";
    const json = str(r.position_json) ?? "{}";
    let cached = this.parsed.get(id);
    if (cached?.json !== json) {
      cached = { json, position: fromJson(json) as Position };
      this.parsed.set(id, cached);
    }
    return toPositionRow(r, cached.position);
  }

  getPosition(id: string): PositionRow | null {
    const row = this.db.prepare("SELECT * FROM positions WHERE id = ?").get(id);
    return row ? this.toRow(row) : null;
  }

  /** Positions whose state token still exists, in creation order. */
  openPositions(): PositionRow[] {
    return this.db
      .prepare("SELECT * FROM positions WHERE state != 'closed' ORDER BY seq")
      .all()
      .map((r) => this.toRow(r));
  }

  /** A page of positions, newest first; `before` is the `seq` cursor of the previous page. */
  listPositions(q: { state?: PositionState; limit: number; before?: number }): PositionRow[] {
    const where: string[] = [];
    const args: SQLInputValue[] = [];
    if (q.state !== undefined) {
      where.push("state = ?");
      args.push(q.state);
    }
    if (q.before !== undefined) {
      where.push("seq < ?");
      args.push(q.before);
    }
    const sql = `SELECT * FROM positions ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`;
    return this.db
      .prepare(sql)
      .all(...args, q.limit)
      .map((r) => this.toRow(r));
  }

  /** Writes the live state of a position decoded from the chain, as of the transaction `at`. */
  upsertLive(p: Position, at: TxPoint, first: TxPoint = at): void {
    const d = p.datum;
    this.db
      .prepare(
        `INSERT INTO positions (id, state, tx_hash, output_index, position_json, cycle,
           principal_amount, ratio_bps, term_ms, end_kind, expires_at, collateral_lovelace,
           rewards_to, stake_hash, reward_address, first_slot, created_at, updated_slot, updated_at,
           closed_slot, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
         ON CONFLICT (id) DO UPDATE SET state = excluded.state, tx_hash = excluded.tx_hash,
           output_index = excluded.output_index, position_json = excluded.position_json,
           cycle = excluded.cycle, principal_amount = excluded.principal_amount,
           ratio_bps = excluded.ratio_bps, term_ms = excluded.term_ms, end_kind = excluded.end_kind,
           expires_at = excluded.expires_at, collateral_lovelace = excluded.collateral_lovelace,
           rewards_to = excluded.rewards_to, stake_hash = excluded.stake_hash,
           reward_address = excluded.reward_address,
           first_slot = MIN(positions.first_slot, excluded.first_slot),
           created_at = MIN(positions.created_at, excluded.created_at),
           updated_slot = excluded.updated_slot, updated_at = excluded.updated_at,
           closed_slot = NULL, closed_at = NULL`,
      )
      .run(
        p.id,
        d.state,
        p.utxo.txHash,
        p.utxo.outputIndex,
        toJson(p),
        d.cycle,
        d.terms.principalAmount.toString(),
        d.terms.ratioBps,
        d.terms.termMs,
        d.terms.end.kind,
        d.state === "offer" ? d.expiresAt : null,
        d.state === "active" ? d.collateralLovelace.toString() : null,
        d.terms.rewardsTo,
        p.stake.scriptHash,
        p.stake.rewardAddress,
        first.slot,
        first.time,
        at.slot,
        at.time,
      );
  }

  /** The state token was burned (Close): the row stays, with its last position. */
  closePosition(id: string, at: TxPoint): void {
    this.db
      .prepare(
        "UPDATE positions SET state = 'closed', closed_slot = ?, closed_at = ?, updated_slot = ?, updated_at = ? WHERE id = ?",
      )
      .run(at.slot, at.time, at.slot, at.time, id);
  }

  /** Every Offer row (expired ones included; the caller filters by phase). */
  offers(): PositionRow[] {
    return this.cached("offers", () =>
      this.db
        .prepare("SELECT * FROM positions WHERE state = 'offer' ORDER BY seq")
        .all()
        .map((r) => this.toRow(r)),
    );
  }

  /**
   * `read()` once per write: the offers book is read on every page view and changes only when
   * the indexer writes. Results are shared, so callers treat them as read-only.
   */
  private cached<T>(key: string, read: () => T): T {
    const version = num(this.db.prepare("SELECT total_changes() AS v").get()?.v) ?? 0;
    // Bounded: many distinct reads between two writes start over rather than grow.
    if (this.readCache.version !== version || this.readCache.entries.size >= 64) {
      this.readCache = { version, entries: new Map() };
    }
    if (this.readCache.entries.has(key)) return this.readCache.entries.get(key) as T;
    const value = read();
    this.readCache.entries.set(key, value);
    return value;
  }

  /** Open positions whose rewards anyone may withdraw (`rewards_to = Some(a)`): the keeper's. */
  keeperPositions(): PositionRow[] {
    return this.db
      .prepare(
        "SELECT * FROM positions WHERE state != 'closed' AND rewards_to IS NOT NULL ORDER BY seq",
      )
      .all()
      .map((r) => this.toRow(r));
  }

  /**
   * Position stake credentials seen: in a position, or in a script output found by the stake
   * scan (IDX-1). The scan's table survives rollbacks, so a loan never becomes unfindable.
   */
  loanStakes(): Credential[] {
    return this.db
      .prepare(
        `SELECT 'script' AS type, stake_hash AS hash FROM positions WHERE state != 'closed'
         UNION SELECT type, hash FROM loan_stakes ORDER BY type, hash`,
      )
      .all()
      .map((r) => ({ type: str(r.type) as CredentialType, hash: str(r.hash) ?? "" }));
  }

  addLoanStakes(stakes: Credential[]): void {
    const stmt = this.db.prepare("INSERT OR IGNORE INTO loan_stakes (type, hash) VALUES (?, ?)");
    for (const s of stakes) stmt.run(s.type, s.hash);
  }

  /** Totals for GET /api/stats; offers that expired by `now` can't be taken, so are not counted. */
  stats(now: number): Stats {
    const sum = (sql: string, ...args: SQLInputValue[]) =>
      this.db
        .prepare(sql)
        .all(...args)
        .reduce((acc, r) => acc + big(r.v), 0n)
        .toString();
    const count = (sql: string) => num(this.db.prepare(sql).get()?.n) ?? 0;
    return {
      offeredPrincipal: sum(
        "SELECT principal_amount AS v FROM positions WHERE state = 'offer' AND expires_at > ?",
        now,
      ),
      lockedLovelace: sum("SELECT collateral_lovelace AS v FROM positions WHERE state = 'active'"),
      activeLoans: count("SELECT COUNT(*) AS n FROM positions WHERE state = 'active'"),
      repaidLoans: count("SELECT COUNT(*) AS n FROM events WHERE type IN ('repaid', 'reposted')"),
      defaultedLoans: count("SELECT COUNT(*) AS n FROM events WHERE type = 'claimed'"),
      treasuryLovelace: sum("SELECT treasury_lovelace AS v FROM withdrawals"),
    };
  }

  /** The view data of `rows`, in one query per table. */
  viewData(rows: PositionRow[]): ViewData {
    return this.cached(`view:${rows.map((r) => r.id).join(",")}`, () => this.readViewData(rows));
  }

  private readViewData(rows: PositionRow[]): ViewData {
    const ids = JSON.stringify(rows.map((r) => r.id));
    const hashes = JSON.stringify(rows.map((r) => r.position.stake.scriptHash));
    const units = JSON.stringify(
      rows.flatMap((r) => [r.position.units.lender, r.position.units.borrower ?? ""]),
    );
    const IN = "IN (SELECT value FROM json_each(?))";
    const data: ViewData = {
      events: new Map(),
      accounts: new Map(),
      earned: new Map(),
      withdrawn: new Map(),
      holders: new Map(),
    };
    for (const r of this.db
      .prepare(`SELECT * FROM events WHERE id ${IN} ORDER BY slot, rowid`)
      .all(ids)) {
      const id = str(r.id) ?? "";
      const list = data.events.get(id) ?? [];
      list.push(toEvent(r));
      data.events.set(id, list);
    }
    for (const r of this.db
      .prepare(`SELECT * FROM stake_accounts WHERE position_id ${IN}`)
      .all(ids)) {
      const account = toAccount(r);
      data.accounts.set(account.positionId, account);
    }
    const sumInto = (map: Map<string, bigint>, sql: string) => {
      for (const r of this.db.prepare(sql).all(hashes)) {
        const key = str(r.stake_hash) ?? "";
        map.set(key, (map.get(key) ?? 0n) + big(r.v));
      }
    };
    sumInto(
      data.earned,
      `SELECT stake_hash, lovelace AS v FROM stake_rewards WHERE stake_hash ${IN}`,
    );
    sumInto(
      data.withdrawn,
      `SELECT stake_hash, lovelace AS v FROM withdrawals WHERE stake_hash ${IN}`,
    );
    for (const r of this.db
      .prepare(`SELECT unit, address FROM holders WHERE unit ${IN}`)
      .all(units)) {
      data.holders.set(str(r.unit) ?? "", str(r.address) ?? "");
    }
    return data;
  }

  // --- events ---

  /** Every event names a real transaction (IDX-3): a guessed or empty hash is refused. */
  addEvent(id: string, type: EventType, at: TxPoint, cycle: number, detail: EventDetail): void {
    if (!/^[0-9a-f]{64}$/.test(at.txHash)) throw new Error(`event ${type}: not a tx hash`);
    this.db
      .prepare(
        "INSERT OR IGNORE INTO events (id, type, tx_hash, slot, time, cycle, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, type, at.txHash, at.slot, at.time, cycle, JSON.stringify(detail));
  }

  events(id: string): EventRow[] {
    return this.db
      .prepare("SELECT * FROM events WHERE id = ? ORDER BY slot, rowid")
      .all(id)
      .map(toEvent);
  }

  /** True when some event of the position already names this transaction. */
  hasEventTx(id: string, txHash: string): boolean {
    return (
      this.db.prepare("SELECT 1 AS x FROM events WHERE id = ? AND tx_hash = ?").get(id, txHash) !==
      undefined
    );
  }

  // --- borrower tokens (INTERFACES.md 4.2: borrower name -> (position id, cycle)) ---

  addBorrowerToken(unit: string, positionId: string, cycle: number, slot: number): void {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO borrower_tokens (unit, position_id, cycle, slot) VALUES (?, ?, ?, ?)",
      )
      .run(unit, positionId, cycle, slot);
  }

  borrowerToken(unit: string): BorrowerTokenRow | null {
    const r = this.db
      .prepare("SELECT unit, position_id, cycle FROM borrower_tokens WHERE unit = ?")
      .get(unit);
    return r
      ? { unit: str(r.unit) ?? "", positionId: str(r.position_id) ?? "", cycle: num(r.cycle) ?? 0 }
      : null;
  }

  /**
   * Units whose holder is followed: every open position's lender token, and every borrower token
   * not burned by a repay (a current loan's, and the orphans a default leaves).
   */
  trackedUnits(): { unit: string; positionId: string; side: Side }[] {
    const lenders = this.db
      .prepare("SELECT id, position_json FROM positions WHERE state != 'closed' ORDER BY seq")
      .all()
      .map((r) => ({
        unit: (fromJson(str(r.position_json) ?? "{}") as Position).units.lender,
        positionId: str(r.id) ?? "",
        side: "lender" as const,
      }));
    const borrowers = this.db
      .prepare(
        `SELECT b.unit, b.position_id FROM borrower_tokens b WHERE NOT EXISTS (
           SELECT 1 FROM events e WHERE e.id = b.position_id AND e.cycle = b.cycle
             AND e.type IN ('repaid', 'reposted'))
         ORDER BY b.slot`,
      )
      .all()
      .map((r) => ({
        unit: str(r.unit) ?? "",
        positionId: str(r.position_id) ?? "",
        side: "borrower" as const,
      }));
    return [...lenders, ...borrowers];
  }

  // --- holders ---

  /** Records who holds `unit`; `address` null means burned or not held: the row is removed. */
  setHolder(
    unit: string,
    positionId: string,
    side: Side,
    address: string | null,
    txHash: string | null,
  ): void {
    if (address === null) {
      this.db.prepare("DELETE FROM holders WHERE unit = ?").run(unit);
      return;
    }
    this.db
      .prepare(
        `INSERT OR REPLACE INTO holders (unit, position_id, side, address, payment_hash, tx_hash)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(unit, positionId, side, address, parseAddress(address)?.payment?.hash ?? null, txHash);
  }

  holder(unit: string): HolderRow | null {
    const r = this.db.prepare("SELECT * FROM holders WHERE unit = ?").get(unit);
    return r ? toHolder(r) : null;
  }

  /** Tokens held at any address with one of these payment credentials. */
  holdingsOf(paymentHashes: string[]): HolderRow[] {
    if (paymentHashes.length === 0) return [];
    const marks = paymentHashes.map(() => "?").join(", ");
    return this.db
      .prepare(`SELECT * FROM holders WHERE payment_hash IN (${marks}) ORDER BY rowid`)
      .all(...paymentHashes)
      .map(toHolder);
  }

  // --- stake accounts ---

  putStakeAccount(a: StakeAccountRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO stake_accounts (position_id, stake_hash, reward_address, registered,
           pool, drep, withdrawable, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        a.positionId,
        a.stakeHash,
        a.rewardAddress,
        a.registered === null ? null : a.registered ? 1 : 0,
        a.pool,
        a.drep,
        a.withdrawable.toString(),
        a.updatedAt,
      );
  }

  stakeAccount(positionId: string): StakeAccountRow | null {
    const r = this.db.prepare("SELECT * FROM stake_accounts WHERE position_id = ?").get(positionId);
    return r ? toAccount(r) : null;
  }

  putStakeRewards(stakeHash: string, rows: { epoch: number; lovelace: bigint }[]): void {
    const stmt = this.db.prepare(
      "INSERT OR REPLACE INTO stake_rewards (stake_hash, epoch, lovelace) VALUES (?, ?, ?)",
    );
    this.transaction(() => {
      for (const r of rows) stmt.run(stakeHash, r.epoch, r.lovelace.toString());
    });
  }

  stakeRewards(stakeHash: string): { epoch: number; lovelace: bigint }[] {
    return this.db
      .prepare("SELECT epoch, lovelace FROM stake_rewards WHERE stake_hash = ? ORDER BY epoch")
      .all(stakeHash)
      .map((r) => ({ epoch: num(r.epoch) ?? 0, lovelace: big(r.lovelace) }));
  }

  addWithdrawal(stakeHash: string, w: WithdrawalRow): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO withdrawals (stake_hash, tx_hash, slot, time, lovelace, treasury_lovelace)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stakeHash,
        w.txHash,
        w.slot,
        w.time,
        w.lovelace.toString(),
        w.treasuryLovelace.toString(),
      );
  }

  withdrawals(stakeHash: string): WithdrawalRow[] {
    return this.db
      .prepare("SELECT * FROM withdrawals WHERE stake_hash = ? ORDER BY slot, rowid")
      .all(stakeHash)
      .map((r) => ({
        txHash: str(r.tx_hash) ?? "",
        slot: num(r.slot) ?? 0,
        time: num(r.time) ?? 0,
        lovelace: big(r.lovelace),
        treasuryLovelace: big(r.treasury_lovelace),
      }));
  }

  // --- snapshots of single chain values (Settings, the price record) ---

  setSnapshot(key: "settings" | "price", value: unknown, seenAt: number): void {
    this.db
      .prepare("INSERT OR REPLACE INTO snapshots (key, json, seen_at) VALUES (?, ?, ?)")
      .run(key, toJson(value), seenAt);
  }

  clearSnapshot(key: "settings" | "price"): void {
    this.db.prepare("DELETE FROM snapshots WHERE key = ?").run(key);
  }

  private snapshot(key: "settings" | "price"): unknown {
    const r = this.db.prepare("SELECT json FROM snapshots WHERE key = ?").get(key);
    return r ? fromJson(str(r.json) ?? "null") : null;
  }

  /** The live Settings as last read, null when unknown. */
  settings(): ProtocolSettings | null {
    return this.snapshot("settings") as ProtocolSettings | null;
  }

  /** The protocol price record as last read, null when none was found. */
  price(): PriceState | null {
    return this.snapshot("price") as PriceState | null;
  }

  // --- pools ---

  putPools(pools: PoolInfo[]): void {
    this.transaction(() => {
      this.db.exec("DELETE FROM pools");
      const stmt = this.db.prepare(
        "INSERT OR REPLACE INTO pools (hex, id, ticker) VALUES (?, ?, ?)",
      );
      for (const p of pools) stmt.run(p.hex, p.id, p.ticker);
    });
  }

  pools(): PoolInfo[] {
    return this.db
      .prepare("SELECT hex, id, ticker FROM pools ORDER BY id")
      .all()
      .map((r) => ({ id: str(r.id) ?? "", hex: str(r.hex) ?? "", ticker: str(r.ticker) }));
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
        rewards: big(r.rewards),
        activeStake: big(r.active_stake),
      }))
      .reverse();
  }
}

function toHolder(r: Row): HolderRow {
  return {
    unit: str(r.unit) ?? "",
    positionId: str(r.position_id) ?? "",
    side: (str(r.side) ?? "lender") as Side,
    address: str(r.address) ?? "",
    txHash: str(r.tx_hash),
  };
}

function toEvent(r: Row): EventRow {
  return {
    type: str(r.type) as EventType,
    txHash: str(r.tx_hash) ?? "",
    slot: num(r.slot) ?? 0,
    time: num(r.time) ?? 0,
    cycle: num(r.cycle) ?? 0,
    detail: JSON.parse(str(r.detail_json) ?? "{}") as EventDetail,
  };
}

function toAccount(r: Row): StakeAccountRow {
  const registered = num(r.registered);
  return {
    positionId: str(r.position_id) ?? "",
    stakeHash: str(r.stake_hash) ?? "",
    rewardAddress: str(r.reward_address) ?? "",
    registered: registered === null ? null : registered === 1,
    pool: str(r.pool),
    drep: str(r.drep),
    withdrawable: big(r.withdrawable),
    updatedAt: num(r.updated_at) ?? 0,
  };
}
