// Money: collateral, the open fee and the treasury share (spec/v1.md sections 4
// and 6, INTERFACES.md section 3.2). All integer arithmetic, rounded as the
// validators round.
import type { Fraction, LoanTerms, PriceRecord, ProtocolSettings } from "./types.js";

export const BPS = 10_000n;
export const LOVELACE_PER_ADA = 1_000_000n;
/** Milliseconds in 365 days: `Y` in the fee formula. */
export const YEAR_MS = 31_536_000_000n;
const PPM = 1_000_000n;
/**
 * The least the SDK sends the treasury: 1 ADA, raised by the builders to the min-ADA of the
 * tagged output (about 1.02 ADA: the 28-byte tag makes 1 ADA too little).
 */
export const MIN_TREASURY_LOVELACE = 1_000_000n;

export const ceilDiv = (a: bigint, d: bigint): bigint => (a + d - 1n) / d;

/**
 * `max(min_collateral_lovelace, ceil(principal × ratio_bps × 1e6 × den / (10_000 × num)))`:
 * ADA worth `ratio` times the principal at the price, never below the lender's floor (SM-T05).
 */
export function collateralFor(
  terms: Pick<LoanTerms, "principalAmount" | "ratioBps" | "minCollateralLovelace">,
  price: Pick<PriceRecord, "num" | "den">,
): bigint {
  if (price.num <= 0n || price.den <= 0n) throw new RangeError("a price is positive");
  const atPrice = ceilDiv(
    terms.principalAmount * BigInt(terms.ratioBps) * LOVELACE_PER_ADA * price.den,
    BPS * price.num,
  );
  return atPrice > terms.minCollateralLovelace ? atPrice : terms.minCollateralLovelace;
}

/** `ceil(P × (fee_fixed_ppm × Y + fee_per_year_ppm × T) / (1e6 × Y))`; 0 with the v1 presets. */
export function protocolFee(
  settings: Pick<ProtocolSettings, "feeFixedPpm" | "feePerYearPpm">,
  terms: Pick<LoanTerms, "principalAmount" | "termMs">,
): bigint {
  const rate =
    BigInt(settings.feeFixedPpm) * YEAR_MS + BigInt(settings.feePerYearPpm) * BigInt(terms.termMs);
  return ceilDiv(terms.principalAmount * rate, PPM * YEAR_MS);
}

/** The on-chain minimum treasury share of a withdrawal: `ceil(amount × share / 10_000)`. */
export function treasuryShareMin(amount: bigint, shareBps: number): bigint {
  return ceilDiv(amount * BigInt(shareBps), BPS);
}

/**
 * What the SDK pays the treasury: the minimum, raised to `floor` (min-ADA, 1 ADA by default); 0
 * when there is nothing due (amount 0 or a 0% share), so a 0 withdrawal needs no treasury output
 * (EC-08).
 */
export function treasuryShare(
  amount: bigint,
  shareBps: number,
  floor: bigint = MIN_TREASURY_LOVELACE,
): bigint {
  const min = treasuryShareMin(amount, shareBps);
  if (min === 0n) return 0n;
  return min > floor ? min : floor;
}

/** `a/b <= c/d` for positive denominators, cross-multiplied as the validator does. */
export const fractionLte = (a: Fraction, c: Fraction): boolean => a.num * c.den <= c.num * a.den;

/** The ADA price in principal units per ADA, for display only (never loan math). */
export function priceAsNumber(price: Pick<PriceRecord, "num" | "den">, decimals: number): number {
  return Number(price.num) / Number(price.den) / 10 ** decimals;
}
