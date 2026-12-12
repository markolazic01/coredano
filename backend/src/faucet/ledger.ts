import { DatabaseSync } from "node:sqlite";

export type FaucetAsset = "usdc" | "ada";
export interface ClaimKey {
  kind: "address" | "ip";
  key: string;
}

/**
 * Faucet claims, persisted in SQLite so a restart does not reset the limits (FAU-RATE). A claim
 * is reserved before the transaction is sent and released if it fails, so two requests for one
 * address never both pass the check (node:sqlite is synchronous: check and insert do not
 * interleave).
 */
export class FaucetLedger {
  private readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`CREATE TABLE IF NOT EXISTS faucet_claims (
      id INTEGER PRIMARY KEY,
      asset TEXT NOT NULL,
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      tx_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS faucet_claims_by_key ON faucet_claims (asset, kind, key, at);`);
  }

  /** Claim times of `key` for `asset` since `since`, oldest first. */
  private times(asset: FaucetAsset, k: ClaimKey, since: number): number[] {
    const rows = this.db
      .prepare(
        "SELECT at FROM faucet_claims WHERE asset = ? AND kind = ? AND key = ? AND at > ? ORDER BY at",
      )
      .all(asset, k.kind, k.key, since) as { at: number }[];
    return rows.map((r) => r.at);
  }

  /**
   * When `key` may claim `asset` again: null if it may now. At most `limit` claims in any
   * `windowMs`.
   */
  nextAt(
    asset: FaucetAsset,
    k: ClaimKey,
    limit: number,
    windowMs: number,
    now: number,
  ): number | null {
    const times = this.times(asset, k, now - windowMs);
    if (times.length < limit) return null;
    return (times[times.length - limit] ?? now) + windowMs;
  }

  /**
   * Reserves one claim for every key, or none: returns the latest time any key may claim again
   * when one is over its limit, else the reservation ids.
   */
  reserve(
    asset: FaucetAsset,
    keys: { key: ClaimKey; limit: number }[],
    windowMs: number,
    now: number,
  ): { ok: true; ids: number[] } | { ok: false; retryAt: number } {
    let retryAt: number | null = null;
    for (const { key, limit } of keys) {
      const at = this.nextAt(asset, key, limit, windowMs, now);
      if (at !== null) retryAt = Math.max(retryAt ?? 0, at);
    }
    if (retryAt !== null) return { ok: false, retryAt };
    const insert = this.db.prepare(
      "INSERT INTO faucet_claims (asset, kind, key, at) VALUES (?, ?, ?, ?)",
    );
    const ids = keys.map(({ key }) =>
      Number(insert.run(asset, key.kind, key.key, now).lastInsertRowid),
    );
    // Rows far outside any window are no longer needed.
    this.db.prepare("DELETE FROM faucet_claims WHERE at < ?").run(now - 2 * windowMs);
    return { ok: true, ids };
  }

  confirm(ids: number[], txHash: string): void {
    const update = this.db.prepare("UPDATE faucet_claims SET tx_hash = ? WHERE id = ?");
    for (const id of ids) update.run(txHash, id);
  }

  /** Gives a reservation back: the transaction failed on our side. */
  release(ids: number[]): void {
    const remove = this.db.prepare("DELETE FROM faucet_claims WHERE id = ?");
    for (const id of ids) remove.run(id);
  }

  close(): void {
    this.db.close();
  }
}
