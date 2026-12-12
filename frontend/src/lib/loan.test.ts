import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { riskTable } from "./api/mocks/fixtures";
import {
  adaPriceOf,
  collateralFor,
  coverage,
  estYieldPct,
  formatPct,
  ratioText,
  riskFor,
  riskLine,
  treasuryShare,
} from "./loan";

const ADA = 1_000_000n;
const FLOOR = 5n * ADA;
// 1 ADA = 0.62 tUSDC, tUSDC has 6 decimals: price = 620000 base units per ADA.
const PRICE = { num: 620_000n, den: 1n };

describe("collateral at take (spec 4.2: max(floor, ceil(principal × ratio / price)))", () => {
  it("prices 500 tUSDC at 300% and 0.62 to 2,419.354839 ADA, rounded up", () => {
    // 500 × 3 / 0.62 = 2419.3548387… ADA → 2,419,354,839 lovelace
    expect(collateralFor(500_000_000n, 30_000, FLOOR, PRICE)).toBe(
      2_419_354_839n,
    );
  });

  it("uses the floor when the priced amount is below it", () => {
    expect(collateralFor(1n, 30_000, FLOOR, PRICE)).toBe(FLOOR);
  });

  it("refuses a zero or negative price", () => {
    expect(() =>
      collateralFor(1n, 30_000, FLOOR, { num: 0n, den: 1n }),
    ).toThrow(RangeError);
    expect(() =>
      collateralFor(1n, 30_000, FLOOR, { num: 1n, den: 0n }),
    ).toThrow(RangeError);
  });

  it("always covers ratio × principal at the price, and never more than 1 lovelace over (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 13n }),
        fc.integer({ min: 10_000, max: 100_000 }),
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        fc.bigInt({ min: 1n, max: 10n ** 6n }),
        (p, bps, num, den) => {
          const c = collateralFor(p, bps, 0n, { num, den });
          const need = p * BigInt(bps) * ADA * den; // c × 10000 × num ≥ need
          expect(c * 10_000n * num >= need).toBe(true);
          expect((c - 1n) * 10_000n * num < need).toBe(true);
        },
      ),
      { seed: 42 },
    );
  });

  it("never falls when the ratio rises or the price falls (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.integer({ min: 10_000, max: 50_000 }),
        fc.integer({ min: 0, max: 50_000 }),
        fc.bigInt({ min: 2n, max: 10n ** 7n }),
        (p, bps, more, num) => {
          const base = collateralFor(p, bps, FLOOR, { num, den: 1n });
          expect(
            collateralFor(p, bps + more, FLOOR, { num, den: 1n }),
          ).toBeGreaterThanOrEqual(base);
          expect(
            collateralFor(p, bps, FLOOR, { num: num - 1n, den: 1n }),
          ).toBeGreaterThanOrEqual(base);
        },
      ),
      { seed: 42 },
    );
  });
});

describe("price and coverage", () => {
  it("turns the price fraction into tokens per ADA", () => {
    expect(adaPriceOf(PRICE, 6)).toBeCloseTo(0.62);
  });
  it("is collateral value over the amount owed", () => {
    expect(coverage(2_419_354_839n, 500_000_000n, 0.62, 6)).toBeCloseTo(3);
    expect(coverage(1n, 0n, 0.62, 6)).toBe(Infinity);
  });
});

describe("estimated yield (spec 7, Lend: staking rate × ratio)", () => {
  it("scales the staking rate by the collateral ratio", () => {
    expect(estYieldPct(2.1, 30_000)).toBeCloseTo(6.3);
    expect(estYieldPct(2.1, 25_000)).toBeCloseTo(5.25);
  });
});

describe("risk line from the back-test (spec 7, Lend)", () => {
  it("finds the row for a ratio and a term", () => {
    const r = riskFor(riskTable, 30_000, 90);
    expect(r?.label).toBe("safe");
    expect(
      riskLine(
        r ?? {
          label: "safe",
          defaultPct: 0,
          lossPa: 0,
          fallCoveredPct: 66.7,
          worstFallPct: 0,
        },
      ),
    ).toMatch(/^covered unless ADA falls more than \d+(\.\d)?% in the term$/);
  });
  it("has no row for a term the back-test did not run, or a non-whole term", () => {
    expect(riskFor(riskTable, 30_000, 7)).toBeNull();
    expect(riskFor(riskTable, 30_000, null)).toBeNull();
    expect(riskFor(riskTable, 12_345, 90)).toBeNull();
  });
  it("gets riskier as the ratio falls (every term in the table)", () => {
    for (const term of [30, 90, 180]) {
      const hi = riskFor(riskTable, 40_000, term);
      const lo = riskFor(riskTable, 25_000, term);
      expect(hi && lo && hi.fallCoveredPct > lo.fallCoveredPct).toBe(true);
    }
  });
});

describe("formatting percentages", () => {
  it("keeps one decimal only when needed", () => {
    expect(formatPct(66.666)).toBe("66.7%");
    expect(formatPct(10)).toBe("10%");
    expect(ratioText(30_000)).toBe("300%");
    expect(ratioText(12_550)).toBe("125.5%");
  });
});

describe("treasury share (spec 4.5: max(ceil(10%), 1 ADA))", () => {
  it("takes at least 1 ADA", () => {
    expect(treasuryShare(2n * ADA, 1_000)).toBe(ADA);
  });
  it("takes 10%, rounded up, above 10 ADA", () => {
    expect(treasuryShare(50n * ADA + 1n, 1_000)).toBe(5n * ADA + 1n);
  });
  it("is zero when there is nothing", () => {
    expect(treasuryShare(0n, 1_000)).toBe(0n);
  });
});
