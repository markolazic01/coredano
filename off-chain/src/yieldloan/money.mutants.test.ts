// Tests for the mutants Stryker left alive in money.ts (stryker.config.json):
// the fee's two rates together, its rounding, and a price with a denominator.
import { describe, expect, it } from "vitest";

import { priceAsNumber, protocolFee, YEAR_MS } from "./money.js";

describe("money: Stryker survivors", () => {
  it("SM-T08 the open fee adds the fixed and the yearly rate, prorated to the term", () => {
    const fee = protocolFee(
      { feeFixedPpm: 5_000, feePerYearPpm: 100_000 },
      { principalAmount: 1_000_000_000n, termMs: Number(YEAR_MS / 2n) },
    );
    // 0.5% fixed + 10% a year for half a year = 5.5% of 1,000 tUSDC.
    expect(fee).toBe(55_000_000n);
  });

  it("SM-T08 the open fee rounds up", () => {
    expect(
      protocolFee({ feeFixedPpm: 1, feePerYearPpm: 0 }, { principalAmount: 1n, termMs: 1 }),
    ).toBe(1n);
  });

  it("priceAsNumber divides by the denominator", () => {
    expect(priceAsNumber({ num: 3_000_000n, den: 4n }, 6)).toBe(0.75);
  });
});
