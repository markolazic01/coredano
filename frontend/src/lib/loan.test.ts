import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { OfferView } from "./api/schemas";
import {
  atRiskPrice,
  averageApy,
  borrowQuote,
  collateralFor,
  crashOutcome,
  extraRepayPct,
  FALLBACK_STAKING_APY,
  nearestSize,
  offeredBySize,
  pickOffer,
  principalFor,
  repayFor,
  rewardsGivenUp,
  termOptions,
  YEAR_MS,
  yearlyRatePct,
} from "./loan";

const DAY = 86_400_000;

function offer(o: Partial<OfferView> = {}): OfferView {
  return {
    name: "n",
    utxo: { txHash: "t", outputIndex: 0 },
    lender: { address: "addr_test1l", stake: { type: "key", hash: "l" } },
    principal: { policyId: "p", assetName: "a" },
    principalAmount: 496_000_000n,
    repayAmount: 496_000_000n,
    collateralLovelace: 2_000_000_000n,
    durationMs: 30 * DAY,
    expiresAt: 0,
    loanSizePct: 40,
    lenderAprPct: 5.2,
    ...o,
  };
}

const price = fc.double({ min: 0.05, max: 20, noNaN: true });
const size = fc.integer({ min: 10, max: 75 });
const principal = fc.bigInt({ min: 1_000_000n, max: 10_000_000_000_000n });

describe("yearly rate", () => {
  it("is the staking yield divided by the loan size", () => {
    expect(yearlyRatePct(2.08, 40)).toBeCloseTo(5.2);
    expect(yearlyRatePct(2.08, 50)).toBeCloseTo(4.16);
  });

  it("adds the extra repayment per year", () => {
    expect(yearlyRatePct(2.08, 40, 1, YEAR_MS / 2)).toBeCloseTo(7.2);
  });

  it("falls as the loan size grows (property)", () => {
    fc.assert(
      fc.property(size, size, (a, b) => {
        fc.pre(a < b);
        expect(yearlyRatePct(2.08, a)).toBeGreaterThan(yearlyRatePct(2.08, b));
      }),
    );
  });
});

describe("loan size", () => {
  it("2,000 ADA at $0.62 and 40% supports 496 tUSDC", () => {
    expect(principalFor(2_000_000_000n, 0.62, 40, 6)).toBe(496_000_000n);
    expect(collateralFor(496_000_000n, 0.62, 40, 6)).toBe(2_000_000_000n);
  });

  it("the collateral for a loan always supports at least that loan (property)", () => {
    fc.assert(
      fc.property(principal, price, size, (p, usd, s) => {
        const c = collateralFor(p, usd, s, 6);
        expect(principalFor(c, usd, s, 6)).toBeGreaterThanOrEqual(p);
        expect(principalFor(c - 1n, usd, s, 6)).toBeLessThanOrEqual(p);
      }),
    );
  });

  it("a larger loan size needs less collateral (property)", () => {
    fc.assert(
      fc.property(principal, price, size, size, (p, usd, a, b) => {
        fc.pre(a < b);
        expect(collateralFor(p, usd, a, 6)).toBeGreaterThanOrEqual(
          collateralFor(p, usd, b, 6),
        );
      }),
    );
  });
});

describe("extra repayment", () => {
  it("rounds up and never repays less than the loan (property)", () => {
    fc.assert(
      fc.property(
        principal,
        fc.double({ min: 0, max: 20, noNaN: true }),
        (p, pct) => {
          const r = repayFor(p, pct);
          expect(r).toBeGreaterThanOrEqual(p);
          expect(r - p).toBeGreaterThanOrEqual(
            (p * BigInt(Math.round(pct * 100))) / 10_000n,
          );
        },
      ),
    );
  });

  it("reads back from an offer", () => {
    expect(
      extraRepayPct(offer({ principalAmount: 100n, repayAmount: 101n })),
    ).toBeCloseTo(1);
    expect(extraRepayPct(offer({ principalAmount: 0n, repayAmount: 0n }))).toBe(
      0,
    );
  });
});

describe("at-risk price and crash test", () => {
  it("a typical 40% loan is liquidated at a 50% drop, not before", () => {
    expect(crashOutcome(49).defiLiquidated).toBe(false);
    expect(crashOutcome(50).defiLiquidated).toBe(true);
    expect(crashOutcome(0).liquidationDropPct).toBeCloseTo(50);
    expect(crashOutcome(100).loanToValuePct).toBe(Infinity);
  });

  it("the at-risk price is the price after the liquidating drop (property)", () => {
    fc.assert(
      fc.property(price, fc.integer({ min: 10, max: 79 }), (usd, s) => {
        const risk = atRiskPrice(usd, s);
        expect(risk).toBeLessThan(usd);
        const drop = (1 - risk / usd) * 100;
        expect(drop).toBeCloseTo(crashOutcome(0, s).liquidationDropPct, 6);
      }),
    );
  });

  it("liquidation happens exactly past the threshold (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 99, noNaN: true }),
        size,
        (drop, s) => {
          const o = crashOutcome(drop, s);
          expect(o.defiLiquidated).toBe(o.loanToValuePct >= 80);
        },
      ),
    );
  });
});

describe("borrow quote", () => {
  it("gives the offer's amounts, the repay date and the cost", () => {
    const q = borrowQuote({ ...offer(), loanSizePct: 40 }, 2.08, 1_000);
    expect(q.youGet).toBe(496_000_000n);
    expect(q.youRepay).toBe(496_000_000n);
    expect(q.repayBy).toBe(1_000 + 30 * DAY);
    expect(q.costPerYearPct).toBeCloseTo(5.2);
    expect(q.rewardsGivenUpLovelace).toBe(
      rewardsGivenUp(2_000_000_000n, 2.08, 30 * DAY),
    );
  });

  it("rewards over a year are the staking yield", () => {
    expect(rewardsGivenUp(100_000_000n, 2, YEAR_MS)).toBe(2_000_000n);
  });
});

describe("pickOffer", () => {
  const want = {
    collateralLovelace: 2_000_000_000n,
    loanSizePct: 40,
    durationMs: 30 * DAY,
  };

  it("takes the closest collateral at the same loan size and term", () => {
    const near = offer({ name: "near", collateralLovelace: 2_100_000_000n });
    const far = offer({ name: "far", collateralLovelace: 9_000_000_000n });
    expect(pickOffer([far, near], want)?.name).toBe("near");
  });

  it("prefers the smaller extra repayment on a tie", () => {
    const cheap = offer({ name: "cheap" });
    const dear = offer({ name: "dear", repayAmount: 500_000_000n });
    expect(pickOffer([dear, cheap], want)?.name).toBe("cheap");
    expect(pickOffer([cheap, dear], want)?.name).toBe("cheap");
  });

  it("ignores another loan size or term", () => {
    expect(
      pickOffer([offer({ loanSizePct: 50 }), offer({ durationMs: DAY })], want),
    ).toBeUndefined();
  });
});

describe("terms, buckets and averages", () => {
  it("offers minute terms only on the devnet, inside the bounds", () => {
    const wide = { minDurationMs: 60_000, maxDurationMs: YEAR_MS };
    expect(termOptions("devnet", wide)).toEqual([
      120_000,
      300_000,
      1_800_000,
      30 * DAY,
      60 * DAY,
      90 * DAY,
    ]);
    expect(
      termOptions("preprod", {
        minDurationMs: 3_600_000,
        maxDurationMs: 90 * DAY,
      }),
    ).toEqual([30 * DAY, 60 * DAY, 90 * DAY]);
    expect(
      termOptions("preprod", {
        minDurationMs: 3_600_000,
        maxDurationMs: 45 * DAY,
      }),
    ).toEqual([30 * DAY]);
  });

  it("buckets offered principal by the nearest loan size", () => {
    const rows = offeredBySize([
      offer({ loanSizePct: 41, principalAmount: 5n }),
      offer({ loanSizePct: 52, principalAmount: 7n }),
    ]);
    expect(rows).toEqual([
      { loanSizePct: 30, principal: 0n },
      { loanSizePct: 40, principal: 5n },
      { loanSizePct: 50, principal: 7n },
    ]);
    expect(nearestSize(33)).toBe(30);
  });

  it("averages the staking yield, with a fallback when empty", () => {
    expect(averageApy([{ apyPct: 2 }, { apyPct: 3 }])).toBe(2.5);
    expect(averageApy([])).toBe(FALLBACK_STAKING_APY);
  });
});
