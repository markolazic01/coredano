import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  IndexerStatus,
  report,
  transition,
  type IdleReason,
  type IndexerEvent,
  type IndexerState,
  type ReportedState,
} from "../src/indexer-status.js";

const STALE = 30_000;
const REASONS: IdleReason[] = ["no_chain", "no_sdk", "not_deployed"];
const KINDS: IndexerState["kind"][] = ["idle", "starting", "synced", "error"];

/** One event of each type: the alphabet the exit check tries from every state. */
const ALL_EVENTS: IndexerEvent[] = [
  ...REASONS.map((reason): IndexerEvent => ({ type: "unavailable", reason })),
  { type: "available" },
  { type: "synced", at: 1 },
  { type: "failed", error: "boom" },
  { type: "reset" },
];

const eventArb: fc.Arbitrary<IndexerEvent> = fc.oneof(
  fc.constantFrom(...REASONS).map((reason): IndexerEvent => ({ type: "unavailable", reason })),
  fc.constant<IndexerEvent>({ type: "available" }),
  fc.nat({ max: 1_000_000 }).map((at): IndexerEvent => ({ type: "synced", at })),
  fc
    .string({ minLength: 1, maxLength: 8 })
    .map((error): IndexerEvent => ({ type: "failed", error })),
  fc.constant<IndexerEvent>({ type: "reset" }),
);

/** The model: what the health endpoint should say after these events, written independently. */
interface Model {
  kind: IndexerState["kind"];
  reason: IdleReason | null;
  lastSyncAt: number | null;
  lastError: string | null;
  resets: number;
}

function step(m: Model, e: IndexerEvent): Model {
  if (e.type === "unavailable")
    return { ...m, kind: "idle", reason: e.reason, lastSyncAt: null, lastError: null };
  if (e.type === "available")
    return m.kind === "idle" ? { ...m, kind: "starting", reason: null } : m;
  if (e.type === "synced")
    return { ...m, kind: "synced", reason: null, lastSyncAt: e.at, lastError: null };
  if (e.type === "failed") return { ...m, kind: "error", reason: null, lastError: e.error };
  return {
    ...m,
    kind: "starting",
    reason: null,
    lastSyncAt: null,
    lastError: null,
    resets: m.resets + 1,
  };
}

class Apply implements fc.Command<Model, { status: IndexerStatus; clock: { now: number } }> {
  constructor(readonly event: IndexerEvent) {}
  check = () => true;
  run(m: Model, r: { status: IndexerStatus; clock: { now: number } }): void {
    if (this.event.type === "synced") r.clock.now = Math.max(r.clock.now, this.event.at);
    if (this.event.type === "synced") r.status.apply({ type: "synced", at: r.clock.now });
    else r.status.apply(this.event);
    Object.assign(
      m,
      step(m, this.event.type === "synced" ? { type: "synced", at: r.clock.now } : this.event),
    );
    assertMatches(m, r.status, r.clock.now);
  }
  toString = () => `apply(${JSON.stringify(this.event)})`;
}

class Wait implements fc.Command<Model, { status: IndexerStatus; clock: { now: number } }> {
  constructor(readonly ms: number) {}
  check = () => true;
  run(m: Model, r: { status: IndexerStatus; clock: { now: number } }): void {
    r.clock.now += this.ms;
    assertMatches(m, r.status, r.clock.now);
  }
  toString = () => `wait(${String(this.ms)})`;
}

function expectedState(m: Model, now: number): ReportedState {
  if (m.kind === "synced" && m.lastSyncAt !== null && now - m.lastSyncAt > STALE) return "stale";
  return m.kind;
}

function assertMatches(m: Model, status: IndexerStatus, now: number): void {
  const r = status.report();
  expect(r.state).toBe(expectedState(m, now));
  expect(r.reason).toBe(m.reason);
  expect(r.lastError).toBe(m.lastError);
  expect(r.lastSyncAt).toBe(m.lastSyncAt === null ? null : new Date(m.lastSyncAt).toISOString());
  expect(r.lagMs).toBe(m.lastSyncAt === null ? null : Math.max(0, now - m.lastSyncAt));
  expect(r.resets).toBe(m.resets);
  expect(status.syncing()).toBe(r.state !== "synced");
  // Every reachable state is one of the defined ones, and has a way out.
  const state = status.current();
  expect(KINDS).toContain(state.kind);
  expect(ALL_EVENTS.some((e) => transition(state, e).kind !== state.kind)).toBe(true);
}

describe("indexer status machine (model-based)", () => {
  it("matches the model over any sequence of events and waits", () => {
    const commands = fc.commands(
      [eventArb.map((e) => new Apply(e)), fc.nat({ max: 120_000 }).map((ms) => new Wait(ms))],
      { maxCommands: 60 },
    );
    fc.assert(
      fc.property(commands, (cmds) => {
        const clock = { now: 0 };
        const status = new IndexerStatus(() => clock.now, STALE);
        const model: Model = {
          kind: "starting",
          reason: null,
          lastSyncAt: null,
          lastError: null,
          resets: 0,
        };
        fc.modelRun(() => ({ model, real: { status, clock } }), cmds);
      }),
      { seed: 42, numRuns: 200 },
    );
  });

  it("an error keeps the last good sync time, so the lag keeps growing", () => {
    const s = transition({ kind: "synced", lastSyncAt: 100 }, { type: "failed", error: "down" });
    expect(s).toEqual({ kind: "error", lastError: "down", lastSyncAt: 100 });
    expect(report(s, 1100, STALE)).toMatchObject({ state: "error", lagMs: 1000 });
  });

  it("turns stale exactly after staleAfterMs, not at it", () => {
    fc.assert(
      fc.property(fc.nat({ max: 1e9 }), fc.nat({ max: 1e6 }), (at, staleAfter) => {
        const s: IndexerState = { kind: "synced", lastSyncAt: at };
        expect(report(s, at + staleAfter, staleAfter).state).toBe("synced");
        expect(report(s, at + staleAfter + 1, staleAfter).state).toBe("stale");
      }),
      { seed: 42 },
    );
  });
});

describe("chain clock (LC-13)", () => {
  it("is the server clock before any tip, then advances from the last tip's time", () => {
    const clock = { now: 1_000_000 };
    const status = new IndexerStatus(() => clock.now, STALE);
    expect(status.chainNow()).toBe(1_000_000);
    // The devnet's ledger runs 5 minutes behind the wall clock.
    status.sawTip({ height: 1, hash: "a", slot: 1, time: 700_000 });
    clock.now += 2_000;
    expect(status.chainNow()).toBe(702_000);
    // Seeing the same tip again does not reset the extrapolation.
    status.sawTip({ height: 1, hash: "a", slot: 1, time: 700_000 });
    expect(status.chainNow()).toBe(702_000);
  });
});
