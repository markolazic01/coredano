// The pure helpers the UI and the backend call: phases, available actions,
// renewal dates, error copy, money, presets and the price updater's decision.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { availableActions } from "./actions.js";
import { ERROR_CODES, errorCopy, YieldLoanError } from "./errors.js";
import { ceilDiv, priceAsNumber, treasuryShare, treasuryShareMin } from "./money.js";
import { PRICE_MOVE_BPS, PRICE_REFRESH_MS } from "./presets.js";
import {
  claimFrom,
  dayMs,
  nextPeriodEnd,
  noticeDue,
  phaseOf,
  renewalOf,
  repayWindow,
  termMsForDays,
} from "./time.js";
import { terms } from "./test/fixtures.js";
import type { ActiveDatum, PositionDatum } from "./types.js";
import { medianUsd, moveBps, priceDecision, recordFromUsd } from "./updater.js";

const clock = { repayWindowMs: 60_000, graceMs: 60_000, noticeMs: 120_000 };
const active = (change: Partial<ActiveDatum> = {}): ActiveDatum => ({
  state: "active",
  terms,
  cycle: 0,
  collateralLovelace: 1n,
  openedAt: 0,
  due: 300_000,
  clock,
  ...change,
});
const offer: PositionDatum = { state: "offer", terms, cycle: 0, expiresAt: 1_000 };
const ended: PositionDatum = { state: "ended", terms, cycle: 0, holds: "proceeds" };
const renewable = active({ terms: { ...terms, end: { kind: "renewable" } }, due: null });

describe("phases", () => {
  it("each state and clock edge has one phase", () => {
    expect(phaseOf(offer, 999)).toBe("waiting");
    expect(phaseOf(offer, 1_000)).toBe("expired");
    expect(phaseOf(ended, 0)).toBe("ended");
    expect(phaseOf(renewable, 0)).toBe("running");
    const d = active();
    expect(phaseOf(d, 239_999)).toBe("before-window");
    expect(phaseOf(d, 240_000)).toBe("repay-window");
    expect(phaseOf(d, 300_000)).toBe("grace");
    expect(phaseOf(d, 360_000)).toBe("claimable");
  });

  it("windows exist only with a due date", () => {
    expect(repayWindow(active())).toEqual({ from: 240_000, to: 360_000 });
    expect(repayWindow(renewable)).toBeNull();
    expect(repayWindow(offer)).toBeNull();
    expect(claimFrom(active())).toBe(360_000);
    expect(claimFrom(renewable)).toBeNull();
    expect(claimFrom(ended)).toBeNull();
  });

  it("renewal dates: the next period end and the last moment to give notice for it", () => {
    expect(nextPeriodEnd(renewable, 0)).toBe(300_000);
    expect(nextPeriodEnd(renewable, 300_000)).toBe(600_000);
    expect(nextPeriodEnd(active(), 0)).toBeNull();
    expect(renewalOf(renewable, 0)).toEqual({ nextPeriodEnd: 300_000, noticeBy: 180_000 });
    expect(renewalOf(renewable, 200_000)).toEqual({ nextPeriodEnd: 300_000, noticeBy: 480_000 });
    expect(renewalOf(offer, 0)).toBeNull();
    expect(() => noticeDue(offer, 0)).toThrow(RangeError);
  });

  it("days are minutes on the devnet", () => {
    expect(dayMs("devnet")).toBe(60_000);
    expect(dayMs("preprod")).toBe(86_400_000);
    expect(termMsForDays(30, "devnet")).toBe(1_800_000);
  });
});

describe("available actions (who may do what)", () => {
  const none = { lender: false, borrower: false };
  const lender = { lender: true, borrower: false };
  const borrower = { lender: false, borrower: true };

  it("anyone may take a waiting offer; only the lender closes it", () => {
    expect(availableActions({ datum: offer }, 0, none)).toEqual(["take"]);
    expect(availableActions({ datum: offer }, 2_000, lender)).toEqual([
      "setPayouts",
      "close",
      "withdraw",
      "changePool",
      "transfer",
    ]);
  });

  it("the borrower repays in the window and grace, changes the vote, transfers", () => {
    expect(availableActions({ datum: active() }, 250_000, borrower)).toEqual([
      "repay",
      "changeVote",
      "transfer",
    ]);
    expect(availableActions({ datum: active() }, 0, borrower)).toEqual(["changeVote", "transfer"]);
  });

  it("a claim needs the lender token, unless proceeds_to is set; withdraw likewise", () => {
    expect(availableActions({ datum: active() }, 400_000, none)).toEqual([]);
    expect(availableActions({ datum: active() }, 400_000, lender)).toContain("claim");
    const payout = active({
      terms: { ...terms, proceedsTo: "addr_test1x", rewardsTo: "addr_test1y" },
    });
    expect(availableActions({ datum: payout }, 400_000, none)).toEqual(["claim", "withdraw"]);
  });

  it("SM-P04 the lender changes payouts only before a dated loan's repay window", () => {
    expect(availableActions({ datum: active() }, 239_999, lender)).toContain("setPayouts");
    for (const now of [240_000, 300_000, 360_000])
      expect(availableActions({ datum: active() }, now, lender)).not.toContain("setPayouts");
    expect(availableActions({ datum: renewable }, 1e9, lender)).toContain("setPayouts");
  });

  it("either side gives notice on a running renewable loan", () => {
    expect(availableActions({ datum: renewable }, 0, borrower)).toContain("giveNotice");
    expect(availableActions({ datum: renewable }, 0, lender)).toContain("giveNotice");
    expect(availableActions({ datum: renewable }, 0, none)).not.toContain("giveNotice");
    expect(availableActions({ datum: ended }, 0, borrower)).toEqual([]);
  });
});

describe("error copy", () => {
  it("every code has copy, with its detail and retry date", () => {
    for (const code of ERROR_CODES) {
      const copy = errorCopy(new YieldLoanError(code, "x", { detail: "d", retryAt: 0 }));
      expect(copy.length, code).toBeGreaterThan(10);
    }
    expect(errorCopy(new YieldLoanError("gone", "x", { detail: "closed" }))).toMatch(/closed/);
    expect(
      errorCopy(new YieldLoanError("too-early", "x", { detail: "claim", retryAt: 0 })),
    ).toMatch(/^You can claim on 1970-01-01/);
    expect(errorCopy(new YieldLoanError("too-early", "x"))).toMatch(/later/);
    const cause = new Error("inner");
    expect(new YieldLoanError("chain", "x", { cause }).cause).toBe(cause);
  });
});

describe("money", () => {
  it("ceilDiv rounds up, treasury minimum and floor", () => {
    expect(ceilDiv(10n, 3n)).toBe(4n);
    expect(ceilDiv(9n, 3n)).toBe(3n);
    expect(treasuryShareMin(3_000_001n, 1000)).toBe(300_001n);
    expect(treasuryShare(3_000_000n, 1000, 1_020_000n)).toBe(1_020_000n);
    expect(treasuryShare(50_000_000n, 1000)).toBe(5_000_000n);
    expect(treasuryShare(50_000_000n, 0)).toBe(0n);
    expect(priceAsNumber({ num: 500_000n, den: 1n }, 6)).toBe(0.5);
  });
});

describe("SM-PR04 price updater decision", () => {
  const at = 1_000_000_000;
  const record = { num: 500_000n, den: 1n, asOf: at - 60_000 };
  const opts = { moveBps: PRICE_MOVE_BPS, refreshMs: PRICE_REFRESH_MS };
  const settled = { price: record, next: null, nextApply: null };

  it("SM-PR04 the median of at least two sources, never one", () => {
    expect(medianUsd([0.5])).toBeNull();
    expect(medianUsd([0.5, Number.NaN, -1])).toBeNull();
    expect(medianUsd([0.5, 0.7])).toBeCloseTo(0.6);
    expect(medianUsd([0.9, 0.5, 0.7])).toBe(0.7);
    expect(recordFromUsd(0.5, 6, at)).toEqual({ num: 500_000n, den: 1n, asOf: at });
    expect(recordFromUsd(0, 6, at).num).toBe(1n);
  });

  it("SM-PR04 proposes on a move above 0.5% or when the record is due for refresh", () => {
    const moved = { ...record, num: 503_000n, asOf: at };
    expect(moveBps(record, moved)).toBeCloseTo(60);
    expect(priceDecision(settled, moved, at, opts)).toEqual({ action: "propose", record: moved });
    const old = { ...settled, price: { ...record, asOf: at - PRICE_REFRESH_MS } };
    const same = { ...record, asOf: at };
    expect(priceDecision(old, same, at, opts)).toEqual({ action: "propose", record: same });
  });

  it("SM-PR04 no move and not due, or no quote, does nothing", () => {
    const small = { ...record, num: 502_000n, asOf: at };
    expect(priceDecision(settled, small, at, opts)).toEqual({ action: "none" });
    expect(priceDecision(settled, null, at, opts)).toEqual({ action: "none" });
    expect(moveBps({ num: 0n, den: 1n, asOf: 0 }, record)).toBe(Infinity);
  });

  it("SM-PR04 a pending proposal is applied at next_apply, not before", () => {
    const pending = { price: record, next: { ...record, num: 1n }, nextApply: at };
    expect(priceDecision(pending, null, at - 1, opts)).toEqual({ action: "none" });
    expect(priceDecision(pending, null, at, opts)).toEqual({ action: "apply" });
    expect(priceDecision({ ...pending, nextApply: null }, null, at, opts)).toEqual({
      action: "none",
    });
  });

  it("SM-PR04 property: never proposes on a move of at most 0.5% before the refresh", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -2_500, max: 2_500 }),
        fc.integer({ min: 0, max: 239_999 }),
        (d, age) => {
          const quote = { num: 500_000n + BigInt(d), den: 1n, asOf: at };
          const state = { ...settled, price: { ...record, asOf: at - age } };
          expect(priceDecision(state, quote, at, opts).action).toBe("none");
        },
      ),
    );
  });
});
