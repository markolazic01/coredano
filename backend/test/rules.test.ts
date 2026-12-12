// The time and money rules the API serves (spec 4.1, 12.6; INTERFACES.md 3.1 Phase): a passing
// and a failing case for each boundary, and properties over the whole range.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ActiveDatum, PositionDatum } from "../src/domain.js";
import {
  actionsOf,
  claimFrom,
  collateralFor,
  noticeDue,
  phaseOf,
  renewal,
  repayWindow,
  termDays,
} from "../src/rules.js";
import { CLOCK, DAY, PAYEE, activeDatum, endedDatum, offerDatum, terms } from "./fakes.js";

const T = 10_000_000;
const TERM = 30 * DAY;
const due = T + TERM;
const fixed = activeDatum({}, { openedAt: T, due }) as ActiveDatum;
const running = activeDatum({ end: { kind: "renewable" } }, { openedAt: T }) as ActiveDatum;

describe("phaseOf (INTERFACES.md 3.1)", () => {
  it("an Offer is waiting before expiresAt and expired at it (SM-T02)", () => {
    const d = offerDatum({}, 0, T);
    expect(phaseOf(d, T - 1)).toBe("waiting");
    expect(phaseOf(d, T)).toBe("expired");
  });

  it("a Renewable loan without notice is running at any time (SM-R01)", () => {
    expect(phaseOf(running, T)).toBe("running");
    expect(phaseOf(running, T + 100 * TERM)).toBe("running");
  });

  it("SM-R02 the repay window opens at due - window, inclusive", () => {
    expect(phaseOf(fixed, due - CLOCK.repayWindowMs - 1)).toBe("before-window");
    expect(phaseOf(fixed, due - CLOCK.repayWindowMs)).toBe("repay-window");
  });

  it("grace starts at due, and is still repayable until due + grace (EC-04)", () => {
    expect(phaseOf(fixed, due - 1)).toBe("repay-window");
    expect(phaseOf(fixed, due)).toBe("grace");
    expect(phaseOf(fixed, due + CLOCK.graceMs - 1)).toBe("grace");
  });

  it("SM-D01 / EC-05 claimable from due + grace, inclusive", () => {
    expect(phaseOf(fixed, due + CLOCK.graceMs)).toBe("claimable");
  });

  it("an Ended position is ended", () => {
    expect(phaseOf(endedDatum("proceeds"), T)).toBe("ended");
  });

  it("SM-G07 phases follow each other in time, with no gap and no overlap", () => {
    const order = ["before-window", "repay-window", "grace", "claimable"];
    fc.assert(
      fc.property(fc.integer({ min: T, max: due + 10 * DAY }), fc.nat({ max: DAY }), (a, step) => {
        const pa = order.indexOf(phaseOf(fixed, a));
        const pb = order.indexOf(phaseOf(fixed, a + step));
        expect(pa).toBeGreaterThanOrEqual(0);
        expect(pb).toBeGreaterThanOrEqual(pa);
      }),
      { seed: 7 },
    );
  });
});

describe("repay window and claim date", () => {
  it("SM-R02 the window is [due - window, due + grace)", () => {
    expect(repayWindow(fixed)).toEqual({
      from: due - CLOCK.repayWindowMs,
      to: due + CLOCK.graceMs,
    });
    expect(claimFrom(fixed)).toBe(due + CLOCK.graceMs);
  });

  it("NP-07 no window and no claim date without a due date, or outside Active", () => {
    expect(repayWindow(running)).toBeNull();
    expect(claimFrom(running)).toBeNull();
    expect(repayWindow(offerDatum())).toBeNull();
    expect(claimFrom(endedDatum("nothing"))).toBeNull();
  });

  it("NP-19 uses the loan's own clock, never today's Settings", () => {
    const slow = { ...fixed, clock: { repayWindowMs: 5, graceMs: 7, noticeMs: 0 } };
    expect(repayWindow(slow)).toEqual({ from: due - 5, to: due + 7 });
  });
});

describe("renewal and notice (spec 4.1 Renewable, 12.6)", () => {
  it("UC6 the next period end is the first after now; notice is due notice_ms before it", () => {
    expect(renewal(running, T)).toEqual({
      nextPeriodEnd: T + TERM,
      noticeBy: T + TERM - CLOCK.noticeMs,
    });
    expect(renewal(running, T + TERM)).toEqual({
      nextPeriodEnd: T + 2 * TERM,
      noticeBy: T + 2 * TERM - CLOCK.noticeMs,
    });
    expect(renewal(running, T + TERM - 1)?.nextPeriodEnd).toBe(T + TERM);
  });

  it("none for a fixed loan, a noticed one, or another state", () => {
    expect(renewal(fixed, T)).toBeNull();
    expect(renewal({ ...running, due }, T)).toBeNull();
    expect(renewal(offerDatum({ end: { kind: "renewable" } }), T)).toBeNull();
  });

  it("SM-N03 notice with upper + notice exactly on a period end lands on it", () => {
    expect(noticeDue(running, T + TERM - CLOCK.noticeMs)).toBe(T + TERM);
  });

  it("EC-06 notice 1 ms too late for a period end lands on the next one", () => {
    expect(noticeDue(running, T + TERM - CLOCK.noticeMs + 1)).toBe(T + 2 * TERM);
  });

  it("SM-N03 a notice never sets the opening time (k >= 1)", () => {
    expect(noticeDue({ ...running, clock: { ...CLOCK, noticeMs: 0 } }, T - 5_000)).toBe(T + TERM);
  });

  it("SM-N03 property: the due is a period end, at least notice after upper, the least such", () => {
    fc.assert(
      fc.property(fc.integer({ min: T, max: T + 50 * TERM }), (upper) => {
        const d = noticeDue(running, upper);
        expect((d - T) % TERM).toBe(0);
        expect(d).toBeGreaterThanOrEqual(upper + CLOCK.noticeMs);
        expect(d - TERM < upper + CLOCK.noticeMs || d - TERM <= T).toBe(true);
      }),
      { seed: 11 },
    );
  });
});

describe("collateralFor (SM-T05)", () => {
  // 1 ADA = 0.50 tUSDC: 500_000 units per ADA.
  const price = { num: 500_000n, den: 1n };

  it("locks principal x ratio at the price", () => {
    // 100 tUSDC x 300% / 0.5 = 600 ADA.
    expect(collateralFor(terms(), price)).toBe(600_000_000n);
  });

  it("rounds up, never down", () => {
    expect(collateralFor(terms(), { num: 3n, den: 1n })).toBe(100_000_000_000_000n);
    expect(
      collateralFor(terms({ principalAmount: 1n, ratioBps: 10_000, minCollateralLovelace: 1n }), {
        num: 3n,
        den: 1n,
      }),
    ).toBe(333_334n);
  });

  it("never locks less than the lender's floor", () => {
    expect(collateralFor(terms({ minCollateralLovelace: 900_000_000n }), price)).toBe(900_000_000n);
  });

  it("refuses a zero or negative price", () => {
    expect(() => collateralFor(terms(), { num: 0n, den: 1n })).toThrow(RangeError);
    expect(() => collateralFor(terms(), { num: 1n, den: 0n })).toThrow(RangeError);
  });

  it("property: the least amount whose value covers principal x ratio, or the floor", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.integer({ min: 10_000, max: 50_000 }),
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        fc.bigInt({ min: 1n, max: 10n ** 6n }),
        (principal, ratio, num, den) => {
          const t = terms({
            principalAmount: principal,
            ratioBps: ratio,
            minCollateralLovelace: 1n,
          });
          const c = collateralFor(t, { num, den });
          const need = principal * BigInt(ratio) * 1_000_000n * den;
          expect(c * 10_000n * num >= need).toBe(true);
          expect((c - 1n) * 10_000n * num < need || c === 1n).toBe(true);
        },
      ),
      { seed: 3 },
    );
  });
});

describe("termDays", () => {
  it("whole network days only", () => {
    expect(termDays(30 * DAY, DAY)).toBe(30);
    expect(termDays(30 * DAY + 1, DAY)).toBeNull();
    expect(termDays(0, DAY)).toBeNull();
  });
});

describe("actionsOf (STATE_MACHINES.md 1.3)", () => {
  const ctx = { paused: false, withdrawableLovelace: 0n };
  const at = (d: PositionDatum, now: number, c = ctx) => actionsOf(d, now, c);

  it("UC1 / UC2 a waiting Offer: anyone takes; the lender manages it", () => {
    expect(at(offerDatum({}, 0, T), T - 1)).toEqual({
      lender: ["setPayouts", "close", "changePool", "transfer"],
      borrower: [],
      anyone: ["take"],
    });
  });

  it("SM-T02 an expired Offer cannot be taken, only closed or changed", () => {
    expect(at(offerDatum({}, 0, T), T).anyone).toEqual([]);
  });

  it("EC-13 pause blocks Take and nothing else", () => {
    const paused = { paused: true, withdrawableLovelace: 5n };
    expect(at(offerDatum({}, 0, T), T - 1, paused).anyone).toEqual([]);
    expect(at(offerDatum({}, 0, T), T - 1, paused).lender).toContain("close");
    expect(at(fixed, due, paused).borrower).toContain("repay");
    expect(at(fixed, due + CLOCK.graceMs, paused).lender).toContain("claim");
    expect(at(fixed, T, paused).lender).toContain("withdraw");
    expect(at(endedDatum("proceeds"), T, paused).lender).toContain("close");
  });

  it("SM-R02 repay only inside [due - window, due + grace)", () => {
    expect(at(fixed, due - CLOCK.repayWindowMs - 1).borrower).not.toContain("repay");
    expect(at(fixed, due - CLOCK.repayWindowMs).borrower).toContain("repay");
    expect(at(fixed, due + CLOCK.graceMs - 1).borrower).toContain("repay");
    expect(at(fixed, due + CLOCK.graceMs).borrower).not.toContain("repay");
  });

  it("SM-D01 / SM-D02 the lender claims from due + grace; proceeds_to None", () => {
    expect(at(fixed, due + CLOCK.graceMs - 1).lender).not.toContain("claim");
    expect(at(fixed, due + CLOCK.graceMs)).toMatchObject({ anyone: [] });
    expect(at(fixed, due + CLOCK.graceMs).lender).toContain("claim");
  });

  it("SM-D03 anyone claims when proceeds_to is Some", () => {
    const paid = activeDatum({ proceedsTo: PAYEE }, { openedAt: T, due });
    expect(at(paid, due + CLOCK.graceMs).anyone).toEqual(["claim"]);
    expect(at(paid, due + CLOCK.graceMs).lender).not.toContain("claim");
  });

  it("SM-N01 / SM-N02 either side gives notice on a running Renewable; NP-09 never twice", () => {
    expect(at(running, T).lender).toContain("giveNotice");
    expect(at(running, T).borrower).toContain("giveNotice");
    expect(at(running, T).borrower).not.toContain("repay");
    const noticed = { ...running, due };
    expect(at(noticed, T).lender).not.toContain("giveNotice");
    expect(at(noticed, T).borrower).not.toContain("giveNotice");
    expect(at(fixed, T).lender).not.toContain("giveNotice");
  });

  it("SM-S02 / SM-S03 / NP-14 / NP-15 the lender has the pool, the borrower the vote", () => {
    const a = at(fixed, T);
    expect(a.lender).toContain("changePool");
    expect(a.lender).not.toContain("changeVote");
    expect(a.borrower).toContain("changeVote");
    expect(a.borrower).not.toContain("changePool");
    expect(a.borrower).not.toContain("withdraw");
  });

  it("SM-S06 / SM-S07 withdraw: the lender with rewards_to None, anyone with Some; only when > 0", () => {
    expect(at(fixed, T).lender).not.toContain("withdraw");
    expect(at(fixed, T, { paused: false, withdrawableLovelace: 1n }).lender).toContain("withdraw");
    const toPayee = activeDatum({ rewardsTo: PAYEE }, { openedAt: T, due });
    const w = at(toPayee, T, { paused: false, withdrawableLovelace: 1n });
    expect(w.anyone).toEqual(["withdraw"]);
    expect(w.lender).not.toContain("withdraw");
  });

  it("SM-P04 SEC-01 a dated Active offers SetPayouts only before its repay window opens", () => {
    expect(at(fixed, due - CLOCK.repayWindowMs - 1).lender).toContain("setPayouts");
    expect(at(fixed, due - CLOCK.repayWindowMs).lender).not.toContain("setPayouts");
    expect(at(fixed, due + CLOCK.graceMs - 1).lender).not.toContain("setPayouts");
    expect(at(fixed, due + CLOCK.graceMs).lender).not.toContain("setPayouts");
    // Renewable without notice has no repay window: payouts stay changeable.
    expect(at(running, T + 10 * CLOCK.repayWindowMs).lender).toContain("setPayouts");
  });

  it("SM-X01 Close from Offer and Ended, never from Active", () => {
    expect(at(fixed, T).lender).not.toContain("close");
    expect(at(endedDatum("collateral"), T)).toEqual({
      lender: ["setPayouts", "close", "changePool", "transfer"],
      borrower: [],
      anyone: [],
    });
  });

  it("a closed position has no action", () => {
    expect(actionsOf(null, T, ctx)).toEqual({ lender: [], borrower: [], anyone: [] });
  });
});
