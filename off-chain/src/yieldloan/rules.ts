// The validators' preconditions the SDK checks before building, as pure
// functions (STATE_MACHINES.md sections 3 and 4). Each returns the problem in
// words, or null; builders turn a problem into a `YieldLoanError`.
import { addressCredentials } from "./data.js";
import { YieldLoanError } from "./errors.js";
import { fractionLte } from "./money.js";
import type { Hex, LoanTerms, PriceRecord, ProtocolSettings } from "./types.js";

/**
 * The least lovelace an Offer holds (SM-C06, the loan validator's `min_reserve`). The reserve is
 * fixed for life and Repay must leave exactly that much in the Ended output, which sits at the
 * staked address and may carry both payout addresses: 3 ADA covers the largest one at the ledger's
 * 4,310 lovelace per byte, so a taken loan can always be repaid.
 */
export const MIN_RESERVE_LOVELACE = 3_000_000n;

/** The shortest notice Settings admits (`validators/settings.ak` `min_notice_ms`, review 2). */
export const MIN_NOTICE_MS = 60_000;

/** The largest treasury share Settings admits: 20% (`max_treasury_share_bps`, review 2). */
export const MAX_TREASURY_SHARE_BPS = 2_000;

const HASH28 = /^[0-9a-f]{56}$/;
const PPM = 1_000_000;
const MIN_REPAY_WINDOW_MS = 60_000;
const MAX_VALIDITY_CAP_MS = 10_800_000;

/** SM-C03 / SM-P03: a payout address is a test-network Shelley address, not the loan script. */
export function payoutProblem(address: string, loanScriptHash: Hex): string | null {
  if (!address.startsWith("addr_test1")) return `${address} is not a payment address`;
  let credentials;
  try {
    credentials = addressCredentials(address);
  } catch {
    return `${address} is not a payable address`;
  }
  const { payment, stake } = credentials;
  if (!HASH28.test(payment.hash) || (stake !== null && !HASH28.test(stake.hash))) {
    return `${address} has a malformed credential`;
  }
  if (payment.type === "script" && payment.hash === loanScriptHash) {
    return "a payout cannot go back to the loan script";
  }
  return null;
}

/** SM-C03: terms inside Settings (and the payouts payable). */
export function termsProblem(
  terms: LoanTerms,
  settings: ProtocolSettings,
  loanScriptHash: Hex,
): string | null {
  const s = settings;
  const rules: [boolean, () => string][] = [
    [
      terms.principal.policyId === s.principal.policyId &&
        terms.principal.assetName === s.principal.assetName,
      () => "the principal asset is not the one Settings names",
    ],
    [
      terms.principalAmount >= s.minPrincipal,
      () => `the principal is below the minimum of ${s.minPrincipal.toString()}`,
    ],
    [
      Number.isSafeInteger(terms.ratioBps) &&
        terms.ratioBps >= s.minRatioBps &&
        terms.ratioBps <= s.maxRatioBps,
      () => `the ratio must be between ${String(s.minRatioBps)} and ${String(s.maxRatioBps)} bps`,
    ],
    [
      Number.isSafeInteger(terms.termMs) &&
        terms.termMs >= s.minDurationMs &&
        terms.termMs <= s.maxDurationMs,
      () => `the term must be between ${String(s.minDurationMs)} and ${String(s.maxDurationMs)} ms`,
    ],
    [terms.minCollateralLovelace > 0n, () => "the collateral floor must be positive"],
    [
      terms.end.kind !== "keepLending" || Number.isSafeInteger(terms.end.until),
      () => "keep lending needs an end date",
    ],
  ];
  const broken = rules.find(([ok]) => !ok);
  if (broken !== undefined) return broken[1]();
  for (const payout of [terms.rewardsTo, terms.proceedsTo]) {
    if (payout === null) continue;
    const problem = payoutProblem(payout, loanScriptHash);
    if (problem !== null) return problem;
  }
  return null;
}

/**
 * SM-T04 / EC-01 / EC-02: the price record a Take with validity lower bound `lower` reads. Throws
 * `price-out-of-bounds` or `price-stale` (with `retryAt`, the next update estimate).
 */
export function checkPrice(
  price: PriceRecord,
  settings: ProtocolSettings,
  lower: number,
  retryAt: number,
): void {
  if (
    price.num <= 0n ||
    price.den <= 0n ||
    !fractionLte(settings.minPrice, price) ||
    !fractionLte(price, settings.maxPrice)
  ) {
    throw new YieldLoanError("price-out-of-bounds", "the price is outside Settings' safe range");
  }
  if (price.asOf > lower) {
    throw new YieldLoanError("price-stale", "the price record is dated in the future", { retryAt });
  }
  if (lower - price.asOf > settings.maxPriceAgeMs) {
    throw new YieldLoanError("price-stale", "the price record is too old", { retryAt });
  }
}

/** SM-PR01: what the price instance admits. */
export function priceRecordProblem(p: PriceRecord): string | null {
  if (p.num <= 0n || p.den <= 0n) return "a price is a positive fraction";
  if (!Number.isSafeInteger(p.asOf) || p.asOf < 0) return "as_of is a POSIX time";
  return null;
}

/**
 * SM-ST01 / SM-ST02: the values the Settings validator admits (`validators/settings.ak` and
 * INTERFACES.md section 1.2, "Settings admissibility"); checked before deploy so a bad value fails
 * here and not on chain.
 */
export function settingsProblem(s: ProtocolSettings): string | null {
  const rules: [boolean, string][] = [
    [s.minPrincipal > 0n, "min_principal must be positive"],
    [s.minDurationMs > s.repayWindowMs, "the shortest term must be longer than the repay window"],
    [s.minDurationMs <= s.maxDurationMs, "min_duration_ms is above max_duration_ms"],
    [s.feeFixedPpm >= 0 && s.feePerYearPpm >= 0, "fees cannot be negative"],
    [s.feeFixedPpm <= PPM && s.feePerYearPpm <= PPM, "a fee rate cannot be above 100%"],
    [s.repayWindowMs >= MIN_REPAY_WINDOW_MS, "the repay window must be at least a minute"],
    [s.graceMs >= 0, "grace cannot be negative"],
    [s.maxValidityMs > 0, "max_validity_ms must be positive"],
    [s.maxValidityMs <= MAX_VALIDITY_CAP_MS, "max_validity_ms cannot be above three hours"],
    [payoutProblem(s.treasuryAddress, "") === null, "the treasury address is not payable"],
    [
      HASH28.test(s.principal.policyId) && s.principal.assetName.length <= 64,
      "the principal asset needs a 28-byte policy id and a name of at most 32 bytes",
    ],
    [s.minRatioBps >= 10_000, "min_ratio_bps must be at least 10000 (100%)"],
    [s.minRatioBps <= s.maxRatioBps, "min_ratio_bps is above max_ratio_bps"],
    [
      HASH28.test(s.priceNft.policyId) && s.priceNft.assetName.length <= 64,
      "the price NFT needs a 28-byte policy id and a name of at most 32 bytes",
    ],
    [s.maxPriceAgeMs > 0, "max_price_age_ms must be positive"],
    [
      s.minPrice.num > 0n && s.minPrice.den > 0n && s.maxPrice.num > 0n && s.maxPrice.den > 0n,
      "price bounds are positive fractions",
    ],
    [fractionLte(s.minPrice, s.maxPrice), "min_price is above max_price"],
    [s.noticeMs >= MIN_NOTICE_MS, "notice_ms must be at least a minute"],
    [
      s.treasuryShareBps >= 0 && s.treasuryShareBps <= MAX_TREASURY_SHARE_BPS,
      "treasury_share_bps must be between 0 and 2000 (20%)",
    ],
  ];
  return rules.find(([ok]) => !ok)?.[1] ?? null;
}
