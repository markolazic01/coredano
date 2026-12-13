// The SDK against the real validators: random action sequences (fast-check
// model-based testing) where every transaction the SDK builds is evaluated by
// the compiled scripts of the blueprint (MeshJS's offline evaluator, Scalus),
// and every refusal the SDK makes for a validator rule is forced into a
// transaction the scripts must reject. A disagreement fails the run, and
// fast-check shrinks it to the shortest sequence that shows it.
import { OfflineEvaluator, type TxPart } from "@meshsdk/core";
import fc from "fast-check";
import { describe, expect, inject, it, vi } from "vitest";

import { readPosition } from "./chain.js";
import { YieldLoanError } from "./errors.js";
import { claimFrom, repayWindow } from "./time.js";
import { rebuild, validityPart, type BuiltTx, type WalletInput } from "./tx/common.js";
import {
  buildClaimDefault,
  buildClose,
  buildCreate,
  buildGiveNotice,
  buildRepay,
  buildTake,
} from "./tx/position.js";
import { buildWithdrawRewards } from "./tx/stake.js";
import type { Ctx, LoanTerms } from "./types.js";
import { rangeOf } from "./validity.js";
import { addresses, network, POOL, SYSTEM_START, terms as baseTerms } from "./test/fixtures.js";
import { Scenario, type Party } from "./test/scenario.js";

/** `force.on` turns the SDK's pure rule checks off, to build what the SDK refuses. */
const force = vi.hoisted(() => ({ on: false }));
vi.mock("./rules.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./rules.js")>();
  return {
    ...real,
    termsProblem: (...a: Parameters<typeof real.termsProblem>) =>
      force.on ? null : real.termsProblem(...a),
    checkPrice: (...a: Parameters<typeof real.checkPrice>) => {
      if (!force.on) real.checkPrice(...a);
    },
  };
});

declare module "vitest" {
  export interface ProvidedContext {
    diffRuns: number;
  }
}

/** How often each outcome happened over the property's runs (built, refused, forced). */
const outcomes = new Map<string, number>();

type Verdict = "accept" | "reject";

/** The real system: the in-memory chain, judged by the compiled scripts. */
class Real {
  readonly s: Scenario;
  readonly ids: string[] = [];
  /** The positions ever taken (Repay, Claim and notice pick among these). */
  readonly loans: string[] = [];
  readonly log: string[] = [];
  private readonly evaluator: OfflineEvaluator;

  constructor(settings: Parameters<typeof Scenario.prototype.setSettings>[0]) {
    this.s = new Scenario({ settings });
    this.evaluator = new OfflineEvaluator(this.s.chain.fetcher(), "preview", network.slotConfig);
  }

  loan(pick: number): string | undefined {
    return this.loans.length === 0 ? undefined : this.loans[pick % this.loans.length];
  }

  id(pick: number): string | undefined {
    return this.ids.length === 0 ? undefined : this.ids[pick % this.ids.length];
  }

  async judge(tx: BuiltTx): Promise<{ verdict: Verdict; why: string }> {
    try {
      await this.evaluator.evaluateTx(tx.cbor);
      return { verdict: "accept", why: "" };
    } catch (error) {
      const failures = (error as { failures?: { logs: string[] }[] }).failures ?? [];
      const logs = failures.flatMap((f) => f.logs).join(" | ");
      return { verdict: "reject", why: `${String(error).split("\n")[0] ?? ""} ${logs}` };
    }
  }

  /**
   * Build with the SDK. A built transaction must pass the scripts and be valid now; it is then
   * applied. A refusal is returned for the caller to force.
   */
  async step(
    name: string,
    build: (ctx: Ctx) => Promise<BuiltTx>,
  ): Promise<{ tx: BuiltTx } | { refused: YieldLoanError }> {
    let tx: BuiltTx;
    try {
      tx = await build(this.s.ctx);
    } catch (error) {
      if (!(error instanceof YieldLoanError)) throw error;
      this.log.push(`${name}: SDK refused (${error.code})`);
      return { refused: error };
    }
    const { verdict, why } = await this.judge(tx);
    this.log.push(`${name}: SDK built, validator ${verdict}`);
    if (verdict === "reject") {
      throw new Error(`disagreement: the SDK built ${name}, the validator rejects it: ${why}`);
    }
    const now = this.s.now;
    if ((tx.validFrom ?? -Infinity) > now || (tx.validTo ?? Infinity) <= now) {
      throw new Error(`the SDK built ${name} with a range that excludes now (${String(now)})`);
    }
    this.s.chain.apply(tx);
    return { tx };
  }

  /** Every run starts with one valid Offer, so the first commands have a position to act on. */
  async offer(): Promise<void> {
    const out = await this.step("create", (ctx) =>
      buildCreate(ctx, {
        ...this.s.wallet("lender"),
        terms: baseTerms,
        expiresAt: this.s.now + 600_000,
        pool: POOL,
      }),
    );
    if ("tx" in out) this.ids.push(out.tx.positionId);
  }

  /** A transaction the SDK refused, built anyway: the scripts must reject it. */
  async mustReject(name: string, tx: BuiltTx | null): Promise<void> {
    if (tx === null) return;
    const { verdict } = await this.judge(tx);
    this.log.push(`${name} (forced): validator ${verdict}`);
    if (verdict === "accept") {
      throw new Error(`disagreement: the SDK refuses ${name}, the validator accepts it`);
    }
  }

  /** Build with the pure rule checks off; null when the builder still refuses. */
  async forced(build: (ctx: Ctx) => Promise<BuiltTx>, at?: number): Promise<BuiltTx | null> {
    force.on = true;
    const ctx = at === undefined ? this.s.ctx : { ...this.s.ctx, now: () => at };
    try {
      return await build(ctx);
    } catch (error) {
      if (error instanceof YieldLoanError) return null;
      throw error;
    } finally {
      force.on = false;
    }
  }

  /** The same transaction with a one-slot validity range at `now` (what a refusal at now means). */
  async retimed(tx: BuiltTx, w: WalletInput): Promise<BuiltTx> {
    const slot = this.s.now - ((this.s.now - SYSTEM_START) % 1_000);
    const parts: TxPart[] = [
      ...(tx.parts ?? []).filter((p) => p.kind !== "validity"),
      ...validityPart(rangeOf(network, slot, slot + 1_000)),
    ];
    return rebuild(this.s.ctx, w, parts, { positionId: tx.positionId, network });
  }
}

type Model = Record<string, never>;
type Cmd = fc.AsyncCommand<Model, Real>;

const cmd = (label: string, run: (r: Real) => Promise<void>): Cmd => ({
  check: () => true,
  run: (_m, r) => run(r),
  toString: () => label,
});

/** Mostly terms inside the devnet Settings, sometimes outside (each bound, one at a time). */
const arbTerms = fc.record({
  principalAmount: fc.oneof(
    { weight: 6, arbitrary: fc.bigInt({ min: 1_000_000n, max: 60_000_000n }) },
    { weight: 1, arbitrary: fc.constantFrom(999_999n, 1n) },
  ),
  ratioBps: fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 25_000, max: 50_000 }) },
    { weight: 1, arbitrary: fc.constantFrom(24_999, 50_001, 10_000) },
  ),
  termMs: fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 120_000, max: 600_000 }) },
    { weight: 1, arbitrary: fc.constantFrom(119_999, 21_900_001, 60_000) },
  ),
  end: fc.oneof(
    fc.constant({ kind: "payBack" as const }),
    fc.constant({ kind: "renewable" as const }),
    fc.integer({ min: 0, max: 2_000_000 }).map((d) => ({ kind: "keepLending" as const, until: d })),
  ),
  proceedsTo: fc.constantFrom(null, addresses.keeper),
  rewardsTo: fc.constantFrom(null, addresses.other),
});

const create = fc
  .record({
    t: arbTerms,
    expiresIn: fc.oneof(
      { weight: 5, arbitrary: fc.integer({ min: 120_000, max: 900_000 }) },
      { weight: 1, arbitrary: fc.integer({ min: 0, max: 120_000 }) },
    ),
    by: party(),
  })
  .map(({ t, expiresIn, by }) =>
    cmd(`create(${show(t)}, expiresIn ${String(expiresIn)}, by ${by})`, async (r) => {
      const now = r.s.now;
      const terms: LoanTerms = {
        ...baseTerms,
        ...t,
        end: t.end.kind === "keepLending" ? { ...t.end, until: now + t.end.until } : t.end,
      };
      const build = (ctx: Ctx) =>
        buildCreate(ctx, { ...r.s.wallet(by), terms, expiresAt: now + expiresIn, pool: POOL });
      const out = await r.step("create", build);
      if ("tx" in out) {
        r.ids.push(out.tx.positionId);
        return;
      }
      if (out.refused.code === "bad-terms") await r.mustReject("create", await r.forced(build));
    }),
  );

const take = fc
  .record({ pick: fc.nat(), by: fc.constantFrom<Party>("borrower", "borrower", "other") })
  .map(({ pick, by }) =>
    cmd(`take(#${String(pick)}, by ${by})`, async (r) => {
      const id = r.id(pick);
      if (id === undefined) return;
      const build = (ctx: Ctx) => buildTake(ctx, { ...r.s.wallet(by), positionId: id });
      const out = await r.step("take", build);
      if ("tx" in out && !r.loans.includes(id)) r.loans.push(id);
      if ("refused" in out && out.refused.code === "price-out-of-bounds") {
        await r.mustReject("take", await r.forced(build));
      }
    }),
  );

/** A time near a loan's boundaries: the repay window's start, the due date, the claim time. */
const boundary = fc.record({
  at: fc.constantFrom("windowFrom" as const, "due" as const, "claimFrom" as const),
  offset: fc.integer({ min: -90_000, max: 90_000 }),
});
type Jump = typeof boundary extends fc.Arbitrary<infer J> ? J : never;
const maybeJump = fc.option(boundary, { nil: undefined, freq: 3 });

const showJump = (j: Jump | undefined): string =>
  j === undefined ? "now" : `${j.at} ${j.offset >= 0 ? "+" : ""}${String(j.offset)}`;

/** Move the clock (forward only) to the boundary of the loan `id`, if it has a due date. */
async function jumpTo(r: Real, id: string, j: Jump | undefined): Promise<void> {
  if (j === undefined) return;
  const d = (await readPosition(r.s.ctx, id))?.datum;
  if (d?.state !== "active" || d.due === null) return;
  const base = {
    windowFrom: d.due - d.clock.repayWindowMs,
    due: d.due,
    claimFrom: d.due + d.clock.graceMs,
  };
  const t = base[j.at] + j.offset;
  if (t > r.s.now) r.s.at(t);
}

const repay = fc
  .record({
    pick: fc.nat(),
    by: fc.constantFrom<Party>("borrower", "borrower", "other"),
    jump: maybeJump,
  })
  .map(({ pick, by, jump }) =>
    cmd(`repay(#${String(pick)}, by ${by}, at ${showJump(jump)})`, async (r) => {
      const id = r.loan(pick);
      if (id === undefined) return;
      await jumpTo(r, id, jump);
      const before = await readPosition(r.s.ctx, id);
      const w = r.s.wallet(by);
      const build = (ctx: Ctx) => buildRepay(ctx, { ...w, positionId: id });
      const out = await r.step("repay", build);
      const window = before === null ? null : repayWindow(before.datum);
      if (!("refused" in out) || window === null) return;
      const now = r.s.now;
      // Outside the window by more than a slot: the same Repay, built inside it, then moved to now.
      if (now + 1_000 <= window.from || now >= window.to) {
        const inside = await r.forced(build, window.from);
        await r.mustReject("repay", inside === null ? null : await r.retimed(inside, w));
      }
    }),
  );

const claim = fc
  .record({ pick: fc.nat(), by: fc.constantFrom<Party>("lender", "keeper"), jump: maybeJump })
  .map(({ pick, by, jump }) =>
    cmd(`claim(#${String(pick)}, by ${by}, at ${showJump(jump)})`, async (r) => {
      const id = r.loan(pick);
      if (id === undefined) return;
      await jumpTo(r, id, jump);
      const before = await readPosition(r.s.ctx, id);
      const w = r.s.wallet(by);
      const build = (ctx: Ctx) => buildClaimDefault(ctx, { ...w, positionId: id });
      const out = await r.step("claim", build);
      const from = before === null ? null : claimFrom(before.datum);
      if ("refused" in out && from !== null && r.s.now + 1_000 <= from) {
        const after = await r.forced(build, from);
        await r.mustReject("claim", after === null ? null : await r.retimed(after, w));
      }
    }),
  );

const notice = fc
  .record({ pick: fc.nat(), as: fc.constantFrom("lender" as const, "borrower" as const) })
  .map(({ pick, as }) =>
    cmd(`notice(#${String(pick)}, as ${as})`, async (r) => {
      const id = r.loan(pick);
      if (id === undefined) return;
      const by: Party = as;
      await r.step("notice", (ctx) =>
        buildGiveNotice(ctx, { ...r.s.wallet(by), positionId: id, as }),
      );
    }),
  );

const close = fc
  .record({ pick: fc.nat(), by: fc.constantFrom<Party>("lender", "lender", "other") })
  .map(({ pick, by }) =>
    cmd(`close(#${String(pick)}, by ${by})`, async (r) => {
      const id = r.id(pick);
      if (id === undefined) return;
      await r.step("close", (ctx) => buildClose(ctx, { ...r.s.wallet(by), positionId: id }));
    }),
  );

const withdraw = fc
  .record({ pick: fc.nat(), by: fc.constantFrom<Party>("lender", "keeper") })
  .map(({ pick, by }) =>
    cmd(`withdraw(#${String(pick)}, by ${by})`, async (r) => {
      const id = r.id(pick);
      if (id === undefined) return;
      await r.step("withdraw", (ctx) =>
        buildWithdrawRewards(ctx, { ...r.s.wallet(by), positionId: id }),
      );
    }),
  );

const reward = fc
  .record({ pick: fc.nat(), lovelace: fc.bigInt({ min: 1n, max: 50_000_000n }) })
  .map(({ pick, lovelace }) =>
    cmd(`reward(#${String(pick)}, ${lovelace.toString()})`, (r) => {
      const id = r.id(pick);
      try {
        if (id !== undefined) r.s.reward(id, lovelace);
      } catch {
        // an unregistered account earns nothing
      }
      return Promise.resolve();
    }),
  );

const price = fc
  .constantFrom(1_000n, 9_999n, 10_000n, 250_000n, 500_000n, 500_000n, 100_000_000n, 100_000_001n)
  .map((num) =>
    cmd(`price(${num.toString()})`, (r) => {
      r.s.freshPrice(num);
      return Promise.resolve();
    }),
  );

const advance = fc
  .record({ ms: fc.integer({ min: 0, max: 400_000 }), stale: fc.boolean() })
  .map(({ ms, stale }) =>
    cmd(`advance(${String(ms)}${stale ? ", stale price" : ""})`, (r) => {
      r.s.advance(ms, stale);
      return Promise.resolve();
    }),
  );

const toBoundary = fc.record({ pick: fc.nat(), jump: boundary }).map(({ pick, jump }) =>
  cmd(`toBoundary(#${String(pick)}, ${showJump(jump)})`, async (r) => {
    const id = r.loan(pick);
    if (id !== undefined) await jumpTo(r, id, jump);
  }),
);

function party() {
  return fc.constantFrom<Party>("lender", "lender", "lender", "other");
}

function show(t: Record<string, unknown>): string {
  return JSON.stringify(t, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

const commands = fc.commands(
  [
    create,
    create,
    take,
    take,
    repay,
    repay,
    claim,
    claim,
    notice,
    close,
    withdraw,
    reward,
    price,
    advance,
    toBoundary,
    toBoundary,
  ],
  { maxCommands: 12, size: "max" },
);

const settingsVariant = fc.record({
  feeFixedPpm: fc.constantFrom(0, 5_000),
  feePerYearPpm: fc.constantFrom(0, 100_000),
  treasuryShareBps: fc.constantFrom(0, 1_000, 2_000),
});

/** 50 seeded runs in `just check`; `DIFF_RUNS` (the deep recipe) asks for more. */
const runs = inject("diffRuns") || 50;

describe("the SDK against the compiled validators (differential)", () => {
  it(
    "SM-G01 every transaction the SDK builds passes the scripts; every refusal they share fails them",
    async () => {
      await fc.assert(
        fc.asyncProperty(settingsVariant, commands, async (settings, cmds) => {
          const real = new Real(settings);
          await real.offer();
          await fc.asyncModelRun(() => ({ model: {}, real }), cmds);
          for (const l of real.log) outcomes.set(l, (outcomes.get(l) ?? 0) + 1);
        }),
        { numRuns: runs, seed: 20261213 },
      );
      // The runs reached both sides: the scripts judged built and forced transactions.
      const seen = [...outcomes.keys()];
      for (const action of ["create", "take", "close", "withdraw"]) {
        expect(seen).toContain(`${action}: SDK built, validator accept`);
      }
      for (const action of ["create", "take", "repay", "claim"]) {
        expect(seen).toContain(`${action} (forced): validator reject`);
      }
    },
    runs * 2_000,
  );

  it("the forced path is live: a Create the SDK refuses for its ratio is built and rejected", async () => {
    const r = new Real({});
    const build = (ctx: Ctx) =>
      buildCreate(ctx, {
        ...r.s.wallet("lender"),
        terms: { ...baseTerms, ratioBps: 60_000 },
        expiresAt: r.s.now + 600_000,
        pool: POOL,
      });
    const out = await r.step("create", build);
    expect("refused" in out && out.refused.code).toBe("bad-terms");
    const tx = await r.forced(build);
    if (tx === null) throw new Error("the forced Create did not build");
    expect((await r.judge(tx)).verdict).toBe("reject");
  });

  it("SM-R01 SM-D01 a loan the SDK repays, and one it claims, pass the scripts at every step", async () => {
    const r = new Real({ feeFixedPpm: 5_000, treasuryShareBps: 1_000 });
    await r.offer();
    await r.offer();
    const [repaid, claimed] = r.ids as [string, string];
    for (const id of [repaid, claimed]) {
      const out = await r.step("take", (ctx) =>
        buildTake(ctx, { ...r.s.wallet("borrower"), positionId: id }),
      );
      expect("tx" in out).toBe(true);
      r.s.reward(id, 7_000_000n);
    }
    r.loans.push(repaid, claimed);
    await jumpTo(r, repaid, { at: "windowFrom", offset: 1_000 });
    for (const [name, build] of [
      ["repay", (ctx: Ctx) => buildRepay(ctx, { ...r.s.wallet("borrower"), positionId: repaid })],
      [
        "withdraw",
        (ctx: Ctx) => buildWithdrawRewards(ctx, { ...r.s.wallet("lender"), positionId: repaid }),
      ],
      ["close", (ctx: Ctx) => buildClose(ctx, { ...r.s.wallet("lender"), positionId: repaid })],
    ] as const) {
      expect("tx" in (await r.step(name, build)), name).toBe(true);
    }
    await jumpTo(r, claimed, { at: "claimFrom", offset: 1_000 });
    const claim = await r.step("claim", (ctx) =>
      buildClaimDefault(ctx, { ...r.s.wallet("lender"), positionId: claimed }),
    );
    expect("tx" in claim).toBe(true);
    const close = await r.step("close", (ctx) =>
      buildClose(ctx, { ...r.s.wallet("lender"), positionId: claimed }),
    );
    expect("tx" in close).toBe(true);
  });

  it("SM-N01 regression: notice on a renewable loan shorter than the SDK's default range passes", async () => {
    // Found by this differential test: the SDK gave every notice a 210 s range, wider than a
    // 120 s term, and the validator admits at most one term.
    const r = new Real({});
    const out = await r.step("create", (ctx) =>
      buildCreate(ctx, {
        ...r.s.wallet("lender"),
        terms: { ...baseTerms, termMs: 120_000, end: { kind: "renewable" } },
        expiresAt: r.s.now + 600_000,
        pool: POOL,
      }),
    );
    if (!("tx" in out)) throw out.refused;
    const id = out.tx.positionId;
    await r.step("take", (ctx) => buildTake(ctx, { ...r.s.wallet("borrower"), positionId: id }));
    const notice = await r.step("notice", (ctx) =>
      buildGiveNotice(ctx, { ...r.s.wallet("lender"), positionId: id, as: "lender" }),
    );
    if (!("tx" in notice)) throw notice.refused;
    expect((notice.tx.validTo ?? 0) - (notice.tx.validFrom ?? 0)).toBeLessThanOrEqual(120_000);
  });
});
