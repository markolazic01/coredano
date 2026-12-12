import { describe, expect, it } from "vitest";

import { protocolFee, termsForLoanSize, YEAR_MS } from "./fee.js";
import { principalName, principalPolicy } from "./test/fixtures.js";

describe("protocolFee", () => {
  const year = Number(YEAR_MS);

  it("is zero with zero rates", () => {
    expect(protocolFee(100_000_000n, year, { feeFixedPpm: 0, feePerYearPpm: 0 })).toBe(0n);
  });

  it("charges the fixed part regardless of the term", () => {
    expect(protocolFee(100_000_000n, 1, { feeFixedPpm: 5_000, feePerYearPpm: 0 })).toBe(500_000n);
  });

  it("charges the yearly part pro rata", () => {
    const fee = protocolFee(100_000_000n, year / 2, { feeFixedPpm: 0, feePerYearPpm: 10_000 });
    expect(fee).toBe(500_000n);
  });

  // The same vectors as on-chain/lib/yieldloan/tests/properties.ak,
  // fee_vectors_shared_with_the_off_chain_code: 10,000.000000 units at 500 ppm
  // fixed and 9,500 ppm a year.
  it.each([
    ["10 minutes", 600_000, 5_001_808n],
    ["30 days", 30 * 86_400_000, 12_808_220n],
    ["60 days", 60 * 86_400_000, 20_616_439n],
    ["90 days", 90 * 86_400_000, 28_424_658n],
    ["180 days", 180 * 86_400_000, 51_849_316n],
    ["365 days", 365 * 86_400_000, 100_000_000n],
  ])("matches the on-chain vector for %s", (_term, durationMs, expected) => {
    const rates = { feeFixedPpm: 500, feePerYearPpm: 9_500 };
    expect(protocolFee(10_000_000_000n, durationMs, rates)).toBe(expected);
  });

  it("adds both parts and rounds up", () => {
    expect(protocolFee(1n, 1, { feeFixedPpm: 1, feePerYearPpm: 1 })).toBe(1n);
    expect(protocolFee(1_000_000n, year, { feeFixedPpm: 1, feePerYearPpm: 2 })).toBe(3n);
  });
});

describe("termsForLoanSize", () => {
  const principal = { policyId: principalPolicy, assetName: principalName };
  const input = {
    collateralLovelace: 500_000_000n,
    adaUsd: 0.62,
    loanSizePct: 40,
    durationMs: 60_000,
    principal,
    extraRepayPct: 1.5,
  };

  it("lends a share of the collateral's value, with the premium on top", () => {
    expect(termsForLoanSize(input)).toEqual({
      principal,
      principalAmount: 124_000_000n,
      repayAmount: 125_860_000n,
      collateralLovelace: 500_000_000n,
      durationMs: 60_000,
    });
  });

  it("honours the principal's decimals and rounds the principal down", () => {
    const terms = termsForLoanSize({
      ...input,
      collateralLovelace: 1_000_001n,
      adaUsd: 1,
      loanSizePct: 100,
      extraRepayPct: 0,
      principal: { ...principal, decimals: 0 },
    });
    expect(terms.principalAmount).toBe(1n);
    expect(terms.repayAmount).toBe(1n);
  });

  it.each([
    ["a zero price", { adaUsd: 0 }],
    ["a zero loan size", { loanSizePct: 0 }],
    ["a negative premium", { extraRepayPct: -1 }],
  ])("refuses %s", (_case, override) => {
    expect(() => termsForLoanSize({ ...input, ...override })).toThrow(RangeError);
  });
});
