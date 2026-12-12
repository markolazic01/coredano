import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { OfferView } from "./api/schemas";
import {
  averageApy,
  collateralFor,
  collateralUsd,
  coverRatio,
  extraRepayPct,
  FALLBACK_STAKING_APY,
  healthOf,
  lendReadout,
  principalFor,
  repayFor,
  rewardsGivenUp,
  walkAwayPrice,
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

describe("staking rewards", () => {
  it("rewards over a year are the staking yield", () => {
    expect(rewardsGivenUp(100_000_000n, 2, YEAR_MS)).toBe(2_000_000n);
  });
});

describe("staking yield average (DATA-3)", () => {
  it("averages live points", () => {
    expect(averageApy([{ apyPct: 2 }, { apyPct: 3 }])).toEqual({
      apy: 2.5,
      estimate: false,
    });
  });

  it("falls back and says it is an estimate when empty", () => {
    expect(averageApy([])).toEqual({
      apy: FALLBACK_STAKING_APY,
      estimate: true,
    });
  });
});

describe("walk-away price", () => {
  it("is the repayment over the locked ADA: 500 against 3,571 ADA is $0.14", () => {
    expect(walkAwayPrice(500_000_000n, 3_571_000_000n, 6)).toBeCloseTo(0.14, 2);
  });

  it("is infinite with nothing locked", () => {
    expect(walkAwayPrice(1n, 0n, 6)).toBe(Infinity);
  });

  it("equals loan size × price for a loan sized at today's price (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.double({ min: 0.05, max: 5, noNaN: true }),
        fc.integer({ min: 10, max: 90 }),
        (units, price, size) => {
          const principal = BigInt(units) * 1_000_000n;
          const lock = collateralFor(principal, price, size, 6);
          const walk = walkAwayPrice(principal, lock, 6);
          // collateral rounds up and the price is kept to 6 decimals
          const want = (price * size) / 100;
          expect(Math.abs(walk - want) / want).toBeLessThan(1e-3);
        },
      ),
    );
  });
});

describe("health in words", () => {
  it.each([
    [2.6, "comfortable"],
    [1.5, "comfortable"],
    [1.49, "tight"],
    [1, "tight"],
    [0.99, "under-water"],
  ] as const)("%s× is %s", (ratio, health) => {
    expect(healthOf(ratio)).toBe(health);
  });

  it("cover ratio: 3,571 ADA at $0.35 over 500 is 2.5×", () => {
    expect(coverRatio(3_571_000_000n, 0.35, 500_000_000n, 6)).toBeCloseTo(
      2.5,
      1,
    );
    expect(coverRatio(1n, 1, 0n, 6)).toBe(Infinity);
  });

  it("health never improves as the price falls (property)", () => {
    const rank = { comfortable: 2, tight: 1, "under-water": 0 };
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 5, noNaN: true }),
        fc.double({ min: 0.01, max: 5, noNaN: true }),
        (a, b) => {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          const at = (p: number) =>
            rank[healthOf(coverRatio(3_571_000_000n, p, 500_000_000n, 6))];
          expect(at(lo)).toBeLessThanOrEqual(at(hi));
        },
      ),
    );
  });
});

describe("lend readout (UX_SPEC.md section 4, Lend)", () => {
  const base = {
    principal: 500_000_000n,
    adaUsd: 0.35,
    loanSizePct: 40,
    extraRepayPct: 0,
    termMs: 91 * DAY,
    stakingApyPct: 2.08,
    decimals: 6,
  };

  it("500 tUSDC, 3 mo, 40%, ADA $0.35: ≈5.2%/yr, 3,571 ADA, walk-away $0.14", () => {
    const r = lendReadout(base);
    expect(r.aprPct).toBeCloseTo(5.2, 1);
    expect(r.collateralLovelace / 1_000_000n).toBe(3571n);
    expect(r.collateralUsd).toBeCloseTo(1250, 0);
    expect(r.walkAway).toBeCloseTo(0.14, 2);
    expect(r.halfUsd).toBeCloseTo(625, 0);
    expect(Number(r.earn) / 1e6).toBeCloseTo(6.5, 0);
  });

  it("collateralUsd is ADA × price", () => {
    expect(collateralUsd(2_000_000n, 0.5)).toBe(1);
  });

  it("earnings grow with the term and the extra repayment (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 365 }),
        fc.integer({ min: 1, max: 365 }),
        fc.integer({ min: 0, max: 10 }),
        (d1, d2, extraHalves) => {
          const [s, l] = d1 < d2 ? [d1, d2] : [d2, d1];
          const at = (days: number, extra: number) =>
            lendReadout({ ...base, termMs: days * DAY, extraRepayPct: extra })
              .earn;
          expect(at(s, 0)).toBeLessThanOrEqual(at(l, 0));
          expect(at(s, 0)).toBeLessThanOrEqual(at(s, extraHalves / 2));
        },
      ),
    );
  });

  it("a lower loan size means more ADA locked and a lower walk-away price (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 89 }), (size) => {
        const a = lendReadout({ ...base, loanSizePct: size });
        const b = lendReadout({ ...base, loanSizePct: size + 1 });
        expect(a.collateralLovelace).toBeGreaterThanOrEqual(
          b.collateralLovelace,
        );
        expect(a.walkAway).toBeLessThanOrEqual(b.walkAway + 1e-12);
      }),
    );
  });
});
