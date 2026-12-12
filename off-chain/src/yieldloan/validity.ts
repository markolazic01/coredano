// Validity ranges, in slots, and the loan times they fix. On-chain the bounds
// are the POSIX times the slots start at, so every time is computed from the
// rounded slot, never from the wall clock. spec/yieldloan.md, Time.
import { slotAt, timeAt, type NetworkInput } from "@meshsdk/core";

import { YieldLoanError } from "./data.js";

/** How far back an accept's range starts, to absorb clock skew. */
export const ACCEPT_LAG_MS = 30_000;
/** How long an accept stays valid; its end is when the loan opens. */
export const ACCEPT_TTL_MS = 120_000;

/**
 * The part of the node's forecast horizon a range may use. The horizon is
 * counted from the tip, which lags the wall clock, so a third is kept back.
 */
export const usableHorizonMs = (horizonMs: number): number => Math.floor((horizonMs * 2) / 3);

/**
 * The least time a built transaction must have left before its deadline, so
 * it can still be signed and land. Capped at half the usable horizon, which
 * bounds every range: a devnet's is only seconds.
 */
export const SUBMIT_MARGIN_MS = 60_000;
export const submitMarginMs = (horizonMs: number): number =>
  Math.min(SUBMIT_MARGIN_MS, Math.floor(usableHorizonMs(horizonMs) / 2));

const seconds = (ms: number): string => `${String(Math.ceil(ms / 1000))} s`;

export interface SlotRange {
  invalidBefore?: number;
  invalidHereafter?: number;
}

export interface AcceptTimes {
  range: Required<SlotRange>;
  openedAt: number;
  repayFrom: number;
  defaultFrom: number;
}

/**
 * Accept: a finite range no wider than `maxValidityMs` that ends at or before
 * `expiresAt`. `opened_at` is its upper bound.
 */
export function acceptTimes(
  network: NetworkInput,
  now: number,
  loan: { expiresAt: number; durationMs: number },
  settings: { maxValidityMs: number; repayWindowMs: number; graceMs: number },
  horizonMs: number,
): AcceptTimes {
  const margin = submitMarginMs(horizonMs);
  if (loan.expiresAt <= now) throw new YieldLoanError("the offer has expired", "too-late");
  if (loan.expiresAt - now < margin) {
    throw new YieldLoanError(
      `the offer expires in under ${seconds(margin)}, too soon to sign and submit`,
      "too-late",
    );
  }
  const invalidBefore = slotAt(network, now - ACCEPT_LAG_MS, "up");
  const start = timeAt(network, invalidBefore);
  const ttl = Math.min(ACCEPT_TTL_MS, usableHorizonMs(horizonMs));
  const end = Math.min(start + settings.maxValidityMs, now + ttl, loan.expiresAt);
  const invalidHereafter = slotAt(network, end, "down");
  const openedAt = timeAt(network, invalidHereafter);
  if (openedAt <= now) throw new YieldLoanError("max_validity_ms leaves no time to accept");
  const maturity = openedAt + loan.durationMs;
  const repayFrom = maturity - settings.repayWindowMs;
  const defaultFrom = maturity + settings.graceMs;
  // spec/yieldloan.md, Accept offer: the contract refuses any other order.
  if (!(openedAt < repayFrom && repayFrom < defaultFrom)) {
    throw new YieldLoanError(
      "Settings would open this loan inside its repay window or with no window at all",
    );
  }
  return { range: { invalidBefore, invalidHereafter }, openedAt, repayFrom, defaultFrom };
}

/**
 * Repay: starts at or after `repayFrom` and ends by `defaultFrom` (an exclusive
 * upper bound may equal it, spec/yieldloan.md, Repay) and inside the horizon.
 */
export function repayRange(
  network: NetworkInput,
  now: number,
  loan: { repayFrom: number; defaultFrom: number },
  horizonMs: number,
): Required<SlotRange> {
  const invalidBefore = slotAt(network, loan.repayFrom, "up");
  const opensAt = timeAt(network, invalidBefore);
  if (opensAt > now) {
    throw new YieldLoanError(
      `the repay window opens at ${new Date(opensAt).toISOString()}`,
      "too-early",
      opensAt,
    );
  }
  const margin = submitMarginMs(horizonMs);
  if (loan.defaultFrom <= now) throw new YieldLoanError("the loan is in default", "too-late");
  if (loan.defaultFrom - now < margin) {
    throw new YieldLoanError(
      `the loan defaults in under ${seconds(margin)}, too soon to sign and submit`,
      "too-late",
    );
  }
  const end = Math.min(loan.defaultFrom, now + usableHorizonMs(horizonMs));
  const invalidHereafter = slotAt(network, end, "down");
  if (timeAt(network, invalidHereafter) <= now) {
    throw new YieldLoanError("the node's forecast horizon leaves no time to repay", "too-late");
  }
  return { invalidBefore, invalidHereafter };
}

/** Claim default: starts at or after `defaultFrom`. */
export function claimRange(
  network: NetworkInput,
  now: number,
  loan: { defaultFrom: number },
): SlotRange {
  const invalidBefore = slotAt(network, loan.defaultFrom, "up");
  const opensAt = timeAt(network, invalidBefore);
  if (opensAt > now) {
    throw new YieldLoanError(
      `the loan can be claimed from ${new Date(opensAt).toISOString()}`,
      "too-early",
      opensAt,
    );
  }
  return { invalidBefore };
}
