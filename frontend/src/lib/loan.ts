// Loan math shown on the screens (spec/v1.md sections 3, 5, 6). Amounts are
// bigint base units; the price is the protocol's record: 1 ADA = num / den
// smallest units of the principal.
import type { RiskRow, RiskView } from "./api/schemas";

const LOVELACE_PER_ADA = 1_000_000n;

export interface PriceFraction {
  num: bigint;
  den: bigint;
}

/**
 * spec/v1.md 4.1, Take: max(floor, ceil(principal × ratio_bps × 1e6 × den / (10000 × num))).
 * The same formula the validator checks, so the quote is what the borrower locks.
 */
export function collateralFor(
  principal: bigint,
  ratioBps: number,
  minCollateralLovelace: bigint,
  price: PriceFraction,
): bigint {
  if (price.num <= 0n || price.den <= 0n)
    throw new RangeError("price must be positive");
  const num = principal * BigInt(ratioBps) * LOVELACE_PER_ADA * price.den;
  const den = 10_000n * price.num;
  const atPrice = (num + den - 1n) / den;
  return atPrice > minCollateralLovelace ? atPrice : minCollateralLovelace;
}

/** The ADA price in whole principal units (1 ADA = x tUSDC), for display only. */
export function adaPriceOf(price: PriceFraction, decimals: number): number {
  return Number(price.num) / Number(price.den) / 10 ** decimals;
}

/**
 * The locked ADA's value as a multiple of the loan at an informational price
 * (spec 7, Position: "a collateral gauge with an informational price").
 */
export function coverage(
  collateralLovelace: bigint,
  principal: bigint,
  adaPrice: number,
  decimals: number,
): number {
  const owed = Number(principal) / 10 ** decimals;
  if (owed === 0) return Infinity;
  return ((Number(collateralLovelace) / 1e6) * adaPrice) / owed;
}

/** INTERFACES.md 4.1, `estYieldPct`: stakingRateEstimatePct × ratio ("about X% a year in ADA while lent"). */
export function estYieldPct(stakingRatePct: number, ratioBps: number): number {
  return (stakingRatePct * ratioBps) / 10_000;
}

/** The back-test row for a preset (ratio, term in days); null for any other combination. */
export function riskFor(
  table: RiskRow[],
  ratioBps: number,
  termDays: number | null,
): RiskView | null {
  if (termDays === null) return null;
  const row = table.find(
    (r) => r.ratioBps === ratioBps && r.termDays === termDays,
  );
  if (!row) return null;
  const { label, defaultPct, lossPa, fallCoveredPct, worstFallPct } = row;
  return { label, defaultPct, lossPa, fallCoveredPct, worstFallPct };
}

export const RISK_TEXT = {
  safe: "Safe",
  balanced: "Balanced",
  aggressive: "Aggressive",
} as const;

/** spec/v1.md section 5: one line per (ratio, term). */
export function riskLine(risk: RiskView): string {
  return `covered unless ADA falls more than ${formatPct(risk.fallCoveredPct)} in the term`;
}

/** "66.7%", "60%". */
export function formatPct(pct: number): string {
  const r = Math.round(pct * 10) / 10;
  return `${Number.isInteger(r) ? String(r) : r.toFixed(1)}%`;
}

/** "300%" from 30000 bps. */
export const ratioText = (bps: number): string => formatPct(bps / 100);

/** The treasury's share of a withdrawal: max(ceil(amount × bps / 10000), 1 ADA); 0 for 0 (INTERFACES.md 3.2). */
export function treasuryShare(amount: bigint, shareBps: number): bigint {
  if (amount <= 0n) return 0n;
  const min = (amount * BigInt(shareBps) + 9_999n) / 10_000n;
  return min > LOVELACE_PER_ADA ? min : LOVELACE_PER_ADA;
}
