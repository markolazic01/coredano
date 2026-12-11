// Loan math shown on the screens. Plain words: "loan size" is the loan's value
// as a share of the locked ADA's value; "extra repayment" is repay − principal.
import type { OfferView } from "./api/schemas";
import type { Network } from "./env";

export const YEAR_MS = 31_536_000_000;
const DAY_MS = 86_400_000;
const MICRO = 1_000_000n;

export const LOAN_SIZES = [30, 40, 50] as const;
export const DEFAULT_LOAN_SIZE = 40;
/** Used only when the staking-yield endpoint has no data yet. */
export const FALLBACK_STAKING_APY = 2.08;
/** A typical DeFi loan is liquidated once it reaches this share of the collateral's value. */
export const TYPICAL_LIQUIDATION_PCT = 80;

/**
 * What the lender earns per year, as a share of the loan: the staking rewards
 * of collateral worth (loan ÷ loan size), plus any extra repayment, per year.
 * The borrower's cost per year is the same number: the rewards they give up.
 */
export function yearlyRatePct(
  stakingApyPct: number,
  loanSizePct: number,
  extraRepayPct = 0,
  termMs = YEAR_MS,
): number {
  return (
    stakingApyPct / (loanSizePct / 100) + (extraRepayPct * YEAR_MS) / termMs
  );
}

const microUsd = (adaUsd: number) => BigInt(Math.round(adaUsd * 1e6));
const pctBasis = (pct: number) => BigInt(Math.round(pct * 100)); // 40% → 4000

/** The loan (principal base units) that `collateralLovelace` supports at this loan size. Rounds down. */
export function principalFor(
  collateralLovelace: bigint,
  adaUsd: number,
  loanSizePct: number,
  decimals: number,
): bigint {
  const num =
    collateralLovelace *
    microUsd(adaUsd) *
    pctBasis(loanSizePct) *
    10n ** BigInt(decimals);
  return num / (MICRO * MICRO * 10_000n);
}

/** The ADA a borrower must lock for `principal` at this loan size. Rounds up. */
export function collateralFor(
  principal: bigint,
  adaUsd: number,
  loanSizePct: number,
  decimals: number,
): bigint {
  const num = principal * MICRO * MICRO * 10_000n;
  const den =
    microUsd(adaUsd) * pctBasis(loanSizePct) * 10n ** BigInt(decimals);
  return (num + den - 1n) / den;
}

/** principal plus the extra repayment, rounded up. */
export function repayFor(principal: bigint, extraRepayPct: number): bigint {
  const extra = principal * pctBasis(extraRepayPct);
  return principal + (extra + 9_999n) / 10_000n;
}

export function extraRepayPct(
  offer: Pick<OfferView, "principalAmount" | "repayAmount">,
): number {
  if (offer.principalAmount === 0n) return 0;
  return (
    (Number(offer.repayAmount - offer.principalAmount) /
      Number(offer.principalAmount)) *
    100
  );
}

/** The ADA price below which a typical DeFi loan of this size is liquidated. */
export function atRiskPrice(
  adaUsd: number,
  loanSizePct: number,
  liquidationPct = TYPICAL_LIQUIDATION_PCT,
): number {
  return (adaUsd * loanSizePct) / liquidationPct;
}

export interface CrashOutcome {
  /** the loan as a share of the collateral's value after the drop */
  loanToValuePct: number;
  defiLiquidated: boolean;
  /** the drop at which the typical DeFi loan is liquidated */
  liquidationDropPct: number;
}

export function crashOutcome(
  dropPct: number,
  loanSizePct = DEFAULT_LOAN_SIZE,
  liquidationPct = TYPICAL_LIQUIDATION_PCT,
): CrashOutcome {
  const remaining = Math.max(0, 1 - dropPct / 100);
  const loanToValuePct = remaining === 0 ? Infinity : loanSizePct / remaining;
  return {
    loanToValuePct,
    defiLiquidated: loanToValuePct >= liquidationPct,
    liquidationDropPct: (1 - loanSizePct / liquidationPct) * 100,
  };
}

/** The staking rewards the locked ADA earns over the term; they go to the lender. */
export function rewardsGivenUp(
  collateralLovelace: bigint,
  stakingApyPct: number,
  termMs: number,
): bigint {
  return (
    (collateralLovelace * pctBasis(stakingApyPct) * BigInt(termMs)) /
    (10_000n * BigInt(YEAR_MS))
  );
}

/** An offer whose loan size is known, which needs a price. */
export type PricedOffer = OfferView & { loanSizePct: number };

export interface BorrowQuote {
  offer: PricedOffer;
  youLock: bigint;
  youGet: bigint;
  youRepay: bigint;
  repayBy: number;
  costPerYearPct: number;
  rewardsGivenUpLovelace: bigint;
}

export function borrowQuote(
  offer: PricedOffer,
  stakingApyPct: number,
  now: number,
): BorrowQuote {
  return {
    offer,
    youLock: offer.collateralLovelace,
    youGet: offer.principalAmount,
    youRepay: offer.repayAmount,
    repayBy: now + offer.durationMs,
    costPerYearPct: yearlyRatePct(
      stakingApyPct,
      offer.loanSizePct,
      extraRepayPct(offer),
      offer.durationMs,
    ),
    rewardsGivenUpLovelace: rewardsGivenUp(
      offer.collateralLovelace,
      stakingApyPct,
      offer.durationMs,
    ),
  };
}

const abs = (n: bigint) => (n < 0n ? -n : n);

/** The offer closest to what the borrower asked for, at their loan size (±5 points) and term. */
export function pickOffer(
  offers: OfferView[],
  want: { collateralLovelace: bigint; loanSizePct: number; durationMs: number },
): PricedOffer | undefined {
  const fits = offers.filter(
    (o): o is PricedOffer =>
      o.loanSizePct !== null &&
      Math.abs(o.loanSizePct - want.loanSizePct) <= 5 &&
      o.durationMs === want.durationMs,
  );
  return fits.reduce<PricedOffer | undefined>((best, o) => {
    if (!best) return o;
    const d = abs(o.collateralLovelace - want.collateralLovelace);
    const bestD = abs(best.collateralLovelace - want.collateralLovelace);
    if (d !== bestD) return d < bestD ? o : best;
    return extraRepayPct(o) < extraRepayPct(best) ? o : best;
  }, undefined);
}

/** Term choices inside the Settings bounds; the devnet adds minute-long loans for live demos. */
export function termOptions(
  network: Network,
  bounds: { minDurationMs: number; maxDurationMs: number },
): number[] {
  const days = [30, 60, 90].map((d) => d * DAY_MS);
  const minutes =
    network === "devnet" ? [2 * 60_000, 5 * 60_000, 30 * 60_000] : [];
  return [...minutes, ...days].filter(
    (t) => t >= bounds.minDurationMs && t <= bounds.maxDurationMs,
  );
}

/** Principal on offer per loan-size bucket (30/40/50, nearest), for the market chart. */
export function offeredBySize(
  offers: OfferView[],
): { loanSizePct: number; principal: bigint }[] {
  return LOAN_SIZES.map((size) => ({
    loanSizePct: size,
    principal: offers
      .filter(
        (o) => o.loanSizePct !== null && nearestSize(o.loanSizePct) === size,
      )
      .reduce((sum, o) => sum + o.principalAmount, 0n),
  }));
}

export function nearestSize(pct: number): number {
  return LOAN_SIZES.reduce((best, s) =>
    Math.abs(s - pct) < Math.abs(best - pct) ? s : best,
  );
}

export function averageApy(points: { apyPct: number }[]): number {
  if (points.length === 0) return FALLBACK_STAKING_APY;
  return points.reduce((s, p) => s + p.apyPct, 0) / points.length;
}
