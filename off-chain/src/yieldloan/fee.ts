// The protocol fee (spec/yieldloan.md, Fee) and the loan-size helper the UI
// uses to turn "borrow 40% of my ADA's value" into terms.
import type { AssetId, LoanTerms } from "./types.js";

/** Milliseconds in 365 days: `Y` in the fee formula. */
export const YEAR_MS = 31_536_000_000n;
const PPM = 1_000_000n;

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** Parts per million, from a JS number: 1.5 (percent) at scale 1e4 is 15_000 ppm. */
const scaled = (value: number, scale: number): bigint => BigInt(Math.round(value * scale));

/** fee = ceil( P * (fee_fixed_ppm * Y + fee_per_year_ppm * T) / (1_000_000 * Y) ) */
export function protocolFee(
  principal: bigint,
  durationMs: number,
  params: { feeFixedPpm: number; feePerYearPpm: number },
): bigint {
  const rate =
    BigInt(params.feeFixedPpm) * YEAR_MS + BigInt(params.feePerYearPpm) * BigInt(durationMs);
  return ceilDiv(principal * rate, PPM * YEAR_MS);
}

export interface LoanSizeInput {
  collateralLovelace: bigint;
  /** ADA price in USD, e.g. 0.62. */
  adaUsd: number;
  /** Principal as a percentage of the collateral's USD value, e.g. 40. */
  loanSizePct: number;
  durationMs: number;
  /** The principal asset; `decimals` defaults to 6 (tUSDC). */
  principal: AssetId & { decimals?: number };
  /** The lender's cash premium, as a percentage of the principal, e.g. 1.5. */
  extraRepayPct: number;
}

export type LoanSizeTerms = Pick<
  LoanTerms,
  "principal" | "principalAmount" | "repayAmount" | "collateralLovelace" | "durationMs"
>;

/** Terms for a loan of `loanSizePct` of the collateral's value. Rounds the principal down. */
export function termsForLoanSize(input: LoanSizeInput): LoanSizeTerms {
  if (input.adaUsd <= 0 || input.loanSizePct <= 0 || input.extraRepayPct < 0) {
    throw new RangeError("price and loan size must be positive, the premium not negative");
  }
  const unit = 10n ** BigInt(input.principal.decimals ?? 6);
  const value =
    input.collateralLovelace * scaled(input.adaUsd, 1e6) * scaled(input.loanSizePct, 1e4);
  // lovelace → ADA (1e6), price scale (1e6), percent at scale 1e4 → fraction (1e6).
  const principalAmount = (value * unit) / (PPM * PPM * PPM);
  const repayAmount = ceilDiv(principalAmount * (PPM + scaled(input.extraRepayPct, 1e4)), PPM);
  return {
    principal: { policyId: input.principal.policyId, assetName: input.principal.assetName },
    principalAmount,
    repayAmount,
    collateralLovelace: input.collateralLovelace,
    durationMs: input.durationMs,
  };
}
