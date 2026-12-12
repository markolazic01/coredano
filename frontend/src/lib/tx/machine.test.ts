import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { offerRow, view } from "../../test/views";
import {
  canSign,
  initialTxState,
  isLive,
  nextStatus,
  parseTracked,
  pendingNames,
  positionNameOf,
  serializeTracked,
  SLOW_MS,
  toasts,
  trackedStore,
  txReducer,
  type TrackStatus,
  type Tracked,
  type TxEvent,
  type TxState,
} from "./machine";
import type { TxAction } from "./summary";

const offer = offerRow("book-safe");
const loan = view("borrower-window");
const ACCEPT: TxAction = { kind: "take", offer, drep: null };
const REPAY: TxAction = { kind: "repay", position: loan };

const tracked = (txHash: string, o: Partial<Tracked> = {}): Tracked => ({
  txHash,
  kind: "take",
  name: offer.id,
  title: "Borrow 496 tUSDC",
  doneText: "Done!",
  submittedAt: 0,
  deadline: 1_000_000,
  status: "confirming",
  dismissed: false,
  ...o,
});

const run = (events: TxEvent[], from: TxState = initialTxState) =>
  events.reduce(txReducer, from);

describe("tx reducer: the happy path", () => {
  it("review → building → signing → submitting → tracking → done", () => {
    let s = run([{ type: "open", action: ACCEPT }]);
    expect(s.sheet).toMatchObject({ kind: "review", flow: 1 });
    s = run(
      [
        { type: "sign", flow: 1 },
        { type: "step", flow: 1, step: "signing" },
        { type: "step", flow: 1, step: "submitting" },
        { type: "submitted", flow: 1, tracked: tracked("h1") },
      ],
      s,
    );
    expect(s.sheet).toEqual({
      kind: "tracking",
      flow: 1,
      action: ACCEPT,
      txHash: "h1",
    });
    expect(pendingNames(s)).toEqual(new Set([offer.id]));
    s = txReducer(s, { type: "status", txHash: "h1", status: "done" });
    expect(s.tracked[0]?.status).toBe("done");
    expect(pendingNames(s).size).toBe(0);
  });
});

describe("tx reducer: every ending is its own state", () => {
  const working = run([
    { type: "open", action: ACCEPT },
    { type: "sign", flow: 1 },
  ]);
  it.each(["declined", "taken"] as const)("%s", (kind) => {
    const s = txReducer(working, {
      type: "failed",
      flow: 1,
      error: new Error(kind),
      kind,
    });
    expect(s.sheet.kind).toBe(kind);
  });

  it("error keeps the error, and allows retry", () => {
    const err = new Error("x");
    const s = txReducer(working, {
      type: "failed",
      flow: 1,
      error: err,
      kind: "error",
    });
    expect(s.sheet).toMatchObject({ kind: "error", error: err });
    expect(canSign(s.sheet)).toBe(true);
  });

  it("taken cannot be signed again: pick another offer (FORM-1)", () => {
    const s = txReducer(working, {
      type: "failed",
      flow: 1,
      error: null,
      kind: "taken",
    });
    expect(canSign(s.sheet)).toBe(false);
    expect(txReducer(s, { type: "sign", flow: 1 })).toBe(s);
  });

  it("outcome unknown tracks the local hash and keeps signing off (TX-4)", () => {
    const s = txReducer(working, {
      type: "outcome-unknown",
      flow: 1,
      tracked: tracked("h9", { status: "unknown" }),
    });
    expect(s.sheet.kind).toBe("tracking");
    expect(canSign(s.sheet)).toBe(false);
    expect(pendingNames(s).has(offer.id)).toBe(true);
  });
});

describe("tx reducer: stale flows (TX-1, TX-3)", () => {
  it("a closed flow's late events never move the next flow's sheet", () => {
    let s = run([
      { type: "open", action: ACCEPT },
      { type: "sign", flow: 1 },
      { type: "close" },
      { type: "open", action: REPAY },
    ]);
    const before = s.sheet;
    s = run(
      [
        { type: "step", flow: 1, step: "submitting" },
        { type: "failed", flow: 1, error: null, kind: "declined" },
      ],
      s,
    );
    expect(s.sheet).toBe(before);
  });

  it("a closed flow that still got submitted is tracked, not lost", () => {
    const s = run([
      { type: "open", action: ACCEPT },
      { type: "sign", flow: 1 },
      { type: "close" },
      { type: "submitted", flow: 1, tracked: tracked("late") },
    ]);
    expect(s.sheet.kind).toBe("closed");
    expect(s.tracked.map((t) => t.txHash)).toEqual(["late"]);
    expect(toasts(s).map((t) => t.txHash)).toEqual(["late"]);
  });
});

describe("tracking statuses (TX-4, LC-10)", () => {
  const t = tracked("h", { submittedAt: 0, deadline: 300_000 });
  it("indexed is done", () => {
    expect(nextStatus(t, { indexed: true, onChain: true }, 10)).toBe("done");
  });
  it("on chain but not indexed stays live, slow after 90 s, even past the deadline", () => {
    expect(nextStatus(t, { indexed: false, onChain: true }, 10)).toBe(
      "confirming",
    );
    expect(nextStatus(t, { indexed: false, onChain: true }, SLOW_MS + 1)).toBe(
      "slow",
    );
    expect(nextStatus(t, { indexed: false, onChain: true }, 400_000)).toBe(
      "slow",
    );
  });
  it("not on chain after the deadline is dropped: safe to retry", () => {
    expect(nextStatus(t, { indexed: false, onChain: false }, 300_001)).toBe(
      "dropped",
    );
  });
  it("unknown stays unknown until the chain or the deadline decides", () => {
    const u = { ...t, status: "unknown" as const };
    expect(nextStatus(u, { indexed: false, onChain: false }, SLOW_MS + 5)).toBe(
      "unknown",
    );
    expect(nextStatus(u, { indexed: false, onChain: true }, 10)).toBe(
      "confirming",
    );
    expect(nextStatus(u, { indexed: false, onChain: false }, 300_001)).toBe(
      "dropped",
    );
  });
  it("done and dropped are final", () => {
    let s = run([{ type: "resume", tracked: [tracked("a")] }]);
    s = txReducer(s, { type: "status", txHash: "a", status: "dropped" });
    s = txReducer(s, { type: "status", txHash: "a", status: "confirming" });
    expect(s.tracked[0]?.status).toBe("dropped");
  });
});

describe("toasts", () => {
  it("max 2, newest first, not dismissed, not the one on the sheet", () => {
    const s = run([
      {
        type: "resume",
        tracked: [
          tracked("a", { submittedAt: 1 }),
          tracked("b", { submittedAt: 2 }),
          tracked("c", { submittedAt: 3 }),
        ],
      },
      { type: "dismiss", txHash: "c" },
    ]);
    expect(toasts(s).map((t) => t.txHash)).toEqual(["b", "a"]);
  });
});

describe("persistence across a reload (TX-5)", () => {
  it("keeps only live transactions, and reads them back", () => {
    const list = [
      tracked("a"),
      tracked("b", { status: "done" }),
      tracked("c", { status: "unknown", name: null }),
    ];
    expect(parseTracked(serializeTracked(list)).map((t) => t.txHash)).toEqual([
      "a",
      "c",
    ]);
  });

  it("skips anything malformed", () => {
    expect(parseTracked(null)).toEqual([]);
    expect(parseTracked("{")).toEqual([]);
    expect(parseTracked('{"a":1}')).toEqual([]);
    expect(
      parseTracked('[1, {"txHash": 2}, {"txHash":"x","kind":"nope"}]'),
    ).toEqual([]);
  });

  it("round-trips through storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    trackedStore.save(storage, [tracked("a")]);
    expect(trackedStore.load(storage)[0]?.txHash).toBe("a");
  });
});

describe("positionNameOf", () => {
  it("names the touched position; a new offer has none until built", () => {
    expect(positionNameOf(ACCEPT)).toBe(offer.id);
    expect(positionNameOf(REPAY)).toBe(loan.id);
    expect(positionNameOf({ kind: "claim", position: loan })).toBe(loan.id);
    expect(
      positionNameOf({
        kind: "transfer",
        position: loan,
        side: "borrower",
        unit: "u",
        to: "addr",
      }),
    ).toBe(loan.id);
    expect(
      positionNameOf({
        kind: "create",
        terms: {
          principalAmount: 1n,
          ratioBps: 30_000,
          minCollateralLovelace: 1n,
          termMs: 1,
          end: { kind: "payBack" },
          rewardsTo: null,
          proceedsTo: null,
        },
        expiresAt: 0,
        pool: "pool1",
        poolLabel: "pool1",
      }),
    ).toBeNull();
  });
});

describe("update (the Take's DRep picker edits the action under review)", () => {
  it("replaces the action while in review", () => {
    const s = run([
      { type: "open", action: ACCEPT },
      {
        type: "update",
        action: { ...ACCEPT, drep: { kind: "noConfidence" } } as TxAction,
      },
    ]);
    expect(s.sheet).toMatchObject({
      kind: "review",
      action: { drep: { kind: "noConfidence" } },
    });
  });
  it("is ignored once signing started, or for another kind of action", () => {
    const signing = run([
      { type: "open", action: ACCEPT },
      { type: "sign", flow: 1 },
      {
        type: "update",
        action: { ...ACCEPT, drep: { kind: "noConfidence" } } as TxAction,
      },
    ]);
    expect(signing.sheet).toMatchObject({ kind: "working", action: ACCEPT });
    const other = run([
      { type: "open", action: ACCEPT },
      { type: "update", action: REPAY },
    ]);
    expect(other.sheet).toMatchObject({ kind: "review", action: ACCEPT });
  });
});

// Model-based: random command sequences against a small model of what must hold.
interface Model {
  /** the flow the sheet shows, or null when closed */
  flow: number | null;
  lastFlow: number;
  working: boolean;
  submitted: Map<string, TrackStatus>;
  hashes: number;
}

type Cmd = fc.Command<Model, { s: TxState }>;

const check = (m: Model, r: { s: TxState }) => {
  const s = r.s;
  expect(s.lastFlow).toBe(m.lastFlow);
  expect(s.sheet.kind === "closed" ? null : s.sheet.flow).toBe(m.flow);
  expect(s.sheet.kind === "working").toBe(m.working);
  // Only the newest flow can ever be on the sheet.
  if (s.sheet.kind !== "closed") expect(s.sheet.flow).toBe(s.lastFlow);
  expect(new Map(s.tracked.map((t) => [t.txHash, t.status]))).toEqual(
    m.submitted,
  );
  const live = new Set(
    s.tracked
      .filter((t) => isLive(t.status))
      .flatMap((t) => (t.name ? [t.name] : [])),
  );
  expect(pendingNames(s)).toEqual(live);
  expect(toasts(s).length).toBeLessThanOrEqual(2);
};

const cmd = (
  name: string,
  ev: (m: Model) => TxEvent,
  update: (m: Model) => void,
  can: (m: Model) => boolean = () => true,
): Cmd => ({
  check: can,
  run: (m, r) => {
    const e = ev(m);
    r.s = txReducer(r.s, e);
    update(m);
    check(m, r);
  },
  toString: () => name,
});

const commands = [
  fc.constant(
    cmd(
      "open",
      () => ({ type: "open", action: ACCEPT }),
      (m) => {
        m.lastFlow += 1;
        m.flow = m.lastFlow;
        m.working = false;
      },
    ),
  ),
  fc.constant(
    cmd(
      "close",
      () => ({ type: "close" }),
      (m) => {
        m.flow = null;
        m.working = false;
      },
    ),
  ),
  fc.constant(
    cmd(
      "sign",
      (m) => ({ type: "sign", flow: m.flow ?? -1 }),
      (m) => {
        m.working = true;
      },
      (m) => m.flow !== null && !m.working,
    ),
  ),
  fc.integer({ min: 0, max: 3 }).map((back) =>
    cmd(
      `stale-fail(${String(back)})`,
      (m) => ({
        type: "failed",
        flow: m.lastFlow - 1 - back,
        error: null,
        kind: "declined",
      }),
      () => undefined,
    ),
  ),
  fc
    .constantFrom<"declined" | "taken" | "error">("declined", "taken", "error")
    .map((kind) =>
      cmd(
        `fail(${kind})`,
        (m) => ({ type: "failed", flow: m.flow ?? -1, error: null, kind }),
        (m) => {
          m.working = false;
        },
        (m) => m.working,
      ),
    ),
  fc.boolean().map((stale) =>
    cmd(
      `submit(${stale ? "stale" : "current"})`,
      (m) => ({
        type: "submitted",
        flow: stale ? m.lastFlow - 1 : (m.flow ?? -1),
        tracked: tracked(`h${String(m.hashes)}`, {
          name: `p${String(m.hashes)}`,
        }),
      }),
      (m) => {
        m.submitted.set(`h${String(m.hashes)}`, "confirming");
        m.hashes += 1;
        if (!stale) m.working = false;
      },
      (m) => (stale ? m.lastFlow > 1 : m.working),
    ),
  ),
  fc
    .tuple(
      fc.nat(),
      fc.constantFrom<TrackStatus>(
        "confirming",
        "slow",
        "unknown",
        "done",
        "dropped",
      ),
    )
    .map(([i, status]) =>
      cmd(
        `status(${String(i)}, ${status})`,
        (m) => ({
          type: "status",
          txHash: `h${String(i % Math.max(1, m.hashes))}`,
          status,
        }),
        (m) => {
          const h = `h${String(i % Math.max(1, m.hashes))}`;
          const cur = m.submitted.get(h);
          if (cur !== undefined && isLive(cur)) m.submitted.set(h, status);
        },
      ),
    ),
  fc.nat().map((i) =>
    cmd(
      `dismiss(${String(i)})`,
      (m) => ({
        type: "dismiss",
        txHash: `h${String(i % Math.max(1, m.hashes))}`,
      }),
      () => undefined,
    ),
  ),
];

describe("tx reducer (model-based)", () => {
  it("random flows keep one current flow, track every send, and lock exactly the live positions", () => {
    fc.assert(
      fc.property(fc.commands(commands, { maxCommands: 40 }), (cmds) => {
        fc.modelRun(
          () => ({
            model: {
              flow: null,
              lastFlow: 0,
              working: false,
              submitted: new Map(),
              hashes: 0,
            },
            real: { s: initialTxState },
          }),
          cmds,
        );
      }),
    );
  });
});
