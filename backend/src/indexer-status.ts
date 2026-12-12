import type { Block } from "./chain/types.js";

/** Why the indexer is not running: a missing piece it needs (AGENTS.md rule 4: degrade). */
export type IdleReason = "no_chain" | "no_sdk" | "not_deployed";

/**
 * The indexer's lifecycle (API-1). Every state has an exit: idle leaves when the missing piece
 * appears, starting and error leave on the next sync, synced leaves on a failure or a reset.
 */
export type IndexerState =
  | { kind: "idle"; reason: IdleReason }
  | { kind: "starting" }
  | { kind: "synced"; lastSyncAt: number }
  | { kind: "error"; lastError: string; lastSyncAt: number | null };

export type IndexerEvent =
  | { type: "unavailable"; reason: IdleReason }
  /** The deployment, chain and SDK are all present; the loop runs. */
  | { type: "available" }
  | { type: "synced"; at: number }
  | { type: "failed"; error: string }
  /** The store was cleared (a new deployment, a reset devnet, a fork deeper than kept blocks). */
  | { type: "reset" };

export const INITIAL_STATE: IndexerState = { kind: "starting" };

const lastSyncOf = (s: IndexerState): number | null => {
  switch (s.kind) {
    case "synced":
      return s.lastSyncAt;
    case "error":
      return s.lastSyncAt;
    case "idle":
    case "starting":
      return null;
  }
};

export function transition(state: IndexerState, event: IndexerEvent): IndexerState {
  switch (event.type) {
    case "unavailable":
      return { kind: "idle", reason: event.reason };
    case "available":
      return state.kind === "idle" ? { kind: "starting" } : state;
    case "synced":
      return { kind: "synced", lastSyncAt: event.at };
    case "failed":
      return { kind: "error", lastError: event.error, lastSyncAt: lastSyncOf(state) };
    case "reset":
      return { kind: "starting" };
  }
}

/** What GET /api/health reports. `stale`: synced once, but not for longer than `staleAfterMs`. */
export type ReportedState = "idle" | "starting" | "synced" | "stale" | "error";

export interface IndexerReport {
  state: ReportedState;
  reason: IdleReason | null;
  lastSyncAt: string | null;
  /** Milliseconds since the last successful sync; null before the first one. */
  lagMs: number | null;
  lastError: string | null;
  /** UTxOs at the script that are not valid positions, in the last scan. */
  skipped: number;
  /** Known positions whose current UTxO no longer decodes; they are kept, not closed (IDX-4). */
  undecodable: number;
  /** How many times the store was cleared since boot (IDX-5, IDX-6). */
  resets: number;
}

export function report(
  state: IndexerState,
  now: number,
  staleAfterMs: number,
): Pick<IndexerReport, "state" | "reason" | "lastSyncAt" | "lagMs" | "lastError"> {
  const lastSync = lastSyncOf(state);
  const base = {
    reason: null,
    lastSyncAt: lastSync === null ? null : new Date(lastSync).toISOString(),
    lagMs: lastSync === null ? null : Math.max(0, now - lastSync),
    lastError: null,
  };
  switch (state.kind) {
    case "idle":
      return { ...base, state: "idle", reason: state.reason };
    case "starting":
      return { ...base, state: "starting" };
    case "synced":
      return { ...base, state: now - state.lastSyncAt > staleAfterMs ? "stale" : "synced" };
    case "error":
      return { ...base, state: "error", lastError: state.lastError };
  }
}

/**
 * The indexer's state plus its counters, read by GET /api/health and the list endpoints.
 * Also the chain's clock: loan status follows the ledger's time, not the server's (LC-13).
 */
export class IndexerStatus {
  private state: IndexerState = INITIAL_STATE;
  private skipped = 0;
  private undecodable = 0;
  private resets = 0;
  private tipSeen: { time: number; seenAt: number; hash: string } | null = null;

  constructor(
    private readonly now: () => number,
    private readonly staleAfterMs: number,
  ) {}

  apply(event: IndexerEvent): void {
    if (event.type === "reset") this.resets++;
    this.state = transition(this.state, event);
  }

  markSynced(): void {
    this.apply({ type: "synced", at: this.now() });
  }

  counts(skipped: number, undecodable: number): void {
    this.skipped = skipped;
    this.undecodable = undecodable;
  }

  /** Records the chain tip each sync; the clock advances from the moment a new tip is first seen. */
  sawTip(tip: Block): void {
    if (this.tipSeen?.hash !== tip.hash) {
      this.tipSeen = { time: tip.time, seenAt: this.now(), hash: tip.hash };
    }
  }

  /** The ledger's time now, extrapolated from the last tip; the server clock before any tip. */
  chainNow(): number {
    const now = this.now();
    return this.tipSeen === null ? now : this.tipSeen.time + (now - this.tipSeen.seenAt);
  }

  current(): IndexerState {
    return this.state;
  }

  /** True when the lists may be missing or out of date (anything but synced). */
  syncing(): boolean {
    return this.report().state !== "synced";
  }

  report(): IndexerReport {
    return {
      ...report(this.state, this.now(), this.staleAfterMs),
      skipped: this.skipped,
      undecodable: this.undecodable,
      resets: this.resets,
    };
  }
}
