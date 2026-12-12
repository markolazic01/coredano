// The price updater job (spec 4.3, SM-PR04): read the ADA price, and propose then apply a new
// protocol price record when it moved more than PRICE_MOVE_BPS or the record is older than
// PRICE_REFRESH_MS. The SDK builds the transactions; the admin member key signs them.
import { existsSync, readFileSync } from "node:fs";
import type { PriceRecord } from "../domain.js";
import type { JobOutcome } from "../jobs.js";
import type { Logger } from "../logger.js";
import type { PriceState } from "./record.js";

export type Decision =
  | { action: "none"; reason: "no-record" | "fresh" | "in-flight" }
  | { action: "wait"; until: number }
  | { action: "propose"; record: PriceRecord; reason: "moved" | "refresh" }
  | { action: "apply" };

/** `|q − c| / c` in basis points is more than `moveBps` (cross-multiplied, exact). */
export function movedMoreThan(
  current: Pick<PriceRecord, "num" | "den">,
  quote: Pick<PriceRecord, "num" | "den">,
  moveBps: number,
): boolean {
  const q = quote.num * current.den;
  const c = current.num * quote.den;
  const diff = q > c ? q - c : c - q;
  return diff * 10_000n > BigInt(moveBps) * c;
}

/**
 * What to do now. A pending proposal is applied once `next_apply` is reached (SM-PR02); else a
 * new record is proposed when the price moved more than `moveBps` or the record is at least
 * `refreshMs` old; else nothing.
 */
export function decide(opts: {
  state: PriceState | null;
  quote: PriceRecord;
  now: number;
  moveBps: number;
  refreshMs: number;
}): Decision {
  const { state, quote, now } = opts;
  if (state === null) return { action: "none", reason: "no-record" };
  if (state.next !== null) {
    const applyAt = state.nextApply ?? now;
    return now >= applyAt ? { action: "apply" } : { action: "wait", until: applyAt };
  }
  if (movedMoreThan(state.current, quote, opts.moveBps)) {
    return { action: "propose", record: quote, reason: "moved" };
  }
  if (now - state.current.asOf >= opts.refreshMs) {
    return { action: "propose", record: quote, reason: "refresh" };
  }
  return { action: "none", reason: "fresh" };
}

/** Builds, signs and submits the admin transactions (the SDK's propose and apply builders). */
export interface PricePublisher {
  propose(record: PriceRecord): Promise<string>;
  apply(): Promise<string>;
}

export interface UpdaterStatus {
  state: "off" | "ok" | "error";
  lastRunAt: number | null;
  lastError: string | null;
}

export interface PriceUpdaterDeps {
  enabled: boolean;
  publisher: PricePublisher | null;
  /** The record on chain, from the index. */
  state: () => PriceState | null;
  /** The ADA price as a record at `asOf` (the median of the sources, or the fixed price). */
  quote: (asOf: number) => Promise<PriceRecord>;
  /** The ledger clock. */
  now: () => number;
  moveBps: number;
  refreshMs: number;
  /** A submitted transaction not yet seen by the indexer blocks another one this long. */
  inFlightMs?: number;
  logger: Logger;
}

export class PriceUpdater {
  private lastRunAt: number | null = null;
  private lastError: string | null = null;
  private inFlight: { txHash: string; at: number; seen: PriceState | null } | null = null;

  constructor(private readonly deps: PriceUpdaterDeps) {}

  status(): UpdaterStatus {
    if (!this.deps.enabled || this.deps.publisher === null) {
      return { state: "off", lastRunAt: this.lastRunAt, lastError: this.lastError };
    }
    return {
      state: this.lastError === null ? "ok" : "error",
      lastRunAt: this.lastRunAt,
      lastError: this.lastError,
    };
  }

  /** One run: quote, decide, act. Never throws; the outcome is in `status()`. */
  async runOnce(): Promise<{ decision: Decision | null; txHash: string | null }> {
    const { publisher } = this.deps;
    if (!this.deps.enabled || publisher === null) return { decision: null, txHash: null };
    const now = this.deps.now();
    this.lastRunAt = now;
    try {
      const state = this.deps.state();
      if (this.inFlight !== null) {
        const moved = !sameState(state, this.inFlight.seen);
        if (!moved && now - this.inFlight.at < (this.deps.inFlightMs ?? 120_000)) {
          this.lastError = null;
          return { decision: { action: "none", reason: "in-flight" }, txHash: null };
        }
        this.inFlight = null;
      }
      const quote = await this.deps.quote(Math.floor(now / 1000) * 1000);
      const decision = decide({
        state,
        quote,
        now,
        moveBps: this.deps.moveBps,
        refreshMs: this.deps.refreshMs,
      });
      let txHash: string | null = null;
      if (decision.action === "propose") txHash = await publisher.propose(decision.record);
      if (decision.action === "apply") txHash = await publisher.apply();
      if (txHash !== null) {
        this.inFlight = { txHash, at: now, seen: state };
        this.deps.logger.info({ txHash, action: decision.action }, "price record updated");
      }
      this.lastError = null;
      return { decision, txHash };
    } catch (err) {
      this.lastError = (err as Error).message.slice(0, 300);
      this.deps.logger.warn({ err: this.lastError }, "price update failed");
      return { decision: null, txHash: null };
    }
  }

  /** For `every()`: a failed run is retried sooner. */
  async job(): Promise<JobOutcome> {
    await this.runOnce();
    return this.lastError === null ? "ok" : "empty";
  }
}

function sameState(a: PriceState | null, b: PriceState | null): boolean {
  if (a === null || b === null) return a === b;
  const same = (x: PriceRecord | null, y: PriceRecord | null) =>
    x === null || y === null ? x === y : x.num === y.num && x.den === y.den && x.asOf === y.asOf;
  return same(a.current, b.current) && same(a.next, b.next) && a.nextApply === b.nextApply;
}

/**
 * The devnet's deterministic source switch: a number in `path` (USD per ADA) overrides the
 * configured fixed price without a restart, so a demo can move the price (UC5 re-pricing).
 */
export function fixedUsdSource(path: string, configured: number | null): () => number | null {
  return () => {
    if (!existsSync(path)) return configured;
    const value = Number(readFileSync(path, "utf8").trim());
    return Number.isFinite(value) && value > 0 ? value : configured;
  };
}
