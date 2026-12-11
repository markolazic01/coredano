// Loan math shown on the screens. Plain words: "loan size" is the loan's value
// as a share of the locked ADA's value; "extra repayment" is repay − principal.
import type { OfferView } from "./api/schemas";

export const YEAR_MS = 31_536_000_000;
const MICRO = 1_000_000n;

/** UX_SPEC.md section 6: the loan sizes a lender picks from (the term defaults are among them). */
export const LOAN_SIZES = [30, 35, 40, 45, 50] as const;
/** Used only when the staking-yield endpoint has no data yet; screens then say "estimate". */
export const FALLBACK_STAKING_APY = 2.08;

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

/** The staking yield to quote, and whether it is the fallback rather than live data (DATA-3). */
export interface StakingApy {
  apy: number;
  estimate: boolean;
}

export function averageApy(points: { apyPct: number }[]): StakingApy {
  if (points.length === 0) return { apy: FALLBACK_STAKING_APY, estimate: true };
  return {
    apy: points.reduce((s, p) => s + p.apyPct, 0) / points.length,
    estimate: false,
  };
}

/**
 * The ADA price at which the locked ADA is worth exactly the repayment: below it
 * a borrower may rather keep the tUSDC and let the lender claim the ADA.
 */
export function walkAwayPrice(
  repay: bigint,
  collateralLovelace: bigint,
  decimals: number,
): number {
  if (collateralLovelace === 0n) return Infinity;
  return Number(repay) / 10 ** decimals / (Number(collateralLovelace) / 1e6);
}

/** The locked ADA's value in dollars at `adaUsd`. */
export function collateralUsd(
  collateralLovelace: bigint,
  adaUsd: number,
): number {
  return (Number(collateralLovelace) / 1e6) * adaUsd;
}

export type Health = "comfortable" | "tight" | "under-water";

/** UX_SPEC.md section 4, Borrow card: ADA value over the debt, in words. */
export function healthOf(ratio: number): Health {
  if (ratio >= 1.5) return "comfortable";
  if (ratio >= 1) return "tight";
  return "under-water";
}

/** The locked ADA's value as a multiple of the repayment (tUSDC is $1). */
export function coverRatio(
  collateralLovelace: bigint,
  adaUsd: number,
  repay: bigint,
  decimals: number,
): number {
  const debt = Number(repay) / 10 ** decimals;
  return debt === 0
    ? Infinity
    : collateralUsd(collateralLovelace, adaUsd) / debt;
}

export interface LendReadout {
  aprPct: number;
  /** what the lender earns over the term, in principal base units */
  earn: bigint;
  collateralLovelace: bigint;
  collateralUsd: number;
  walkAway: number;
  /** the collateral's dollar value if ADA halves */
  halfUsd: number;
}

/** The Lend page's right-hand readout (UX_SPEC.md section 4, Lend). */
export function lendReadout(input: {
  principal: bigint;
  adaUsd: number;
  loanSizePct: number;
  extraRepayPct: number;
  termMs: number;
  stakingApyPct: number;
  decimals: number;
}): LendReadout {
  const collateral = collateralFor(
    input.principal,
    input.adaUsd,
    input.loanSizePct,
    input.decimals,
  );
  const aprPct = yearlyRatePct(
    input.stakingApyPct,
    input.loanSizePct,
    input.extraRepayPct,
    input.termMs,
  );
  const earn =
    (input.principal *
      BigInt(Math.round(aprPct * 100)) *
      BigInt(input.termMs)) /
    (10_000n * BigInt(YEAR_MS));
  const usd = collateralUsd(collateral, input.adaUsd);
  return {
    aprPct,
    earn,
    collateralLovelace: collateral,
    collateralUsd: usd,
    walkAway: walkAwayPrice(
      repayFor(input.principal, input.extraRepayPct),
      collateral,
      input.decimals,
    ),
    halfUsd: usd / 2,
  };
}
