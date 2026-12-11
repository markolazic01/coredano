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
  const invalidBefore = slotAt(network, now - ACCEPT_LAG_MS, "up");
  const start = timeAt(network, invalidBefore);
  const ttl = Math.min(ACCEPT_TTL_MS, usableHorizonMs(horizonMs));
  const end = Math.min(start + settings.maxValidityMs, now + ttl, loan.expiresAt);
  const invalidHereafter = slotAt(network, end, "down");
  const openedAt = timeAt(network, invalidHereafter);
  if (openedAt <= now) throw new YieldLoanError("the offer has expired");
  const maturity = openedAt + loan.durationMs;
  return {
    range: { invalidBefore, invalidHereafter },
    openedAt,
    repayFrom: maturity - settings.repayWindowMs,
    defaultFrom: maturity + settings.graceMs,
  };
}

/** Repay: starts at or after `repayFrom`, ends before `defaultFrom` and inside the horizon. */
export function repayRange(
  network: NetworkInput,
  now: number,
  loan: { repayFrom: number; defaultFrom: number },
  horizonMs: number,
): Required<SlotRange> {
  const invalidBefore = slotAt(network, loan.repayFrom, "up");
  const end = Math.min(loan.defaultFrom - 1, now + usableHorizonMs(horizonMs));
  const invalidHereafter = slotAt(network, end, "down");
  if (timeAt(network, invalidBefore) > now) {
    throw new YieldLoanError(`the repay window opens at ${new Date(loan.repayFrom).toISOString()}`);
  }
  if (timeAt(network, invalidHereafter) <= now) throw new YieldLoanError("the loan is in default");
  return { invalidBefore, invalidHereafter };
}

/** Claim default: starts at or after `defaultFrom`. */
export function claimRange(
  network: NetworkInput,
  now: number,
  loan: { defaultFrom: number },
): SlotRange {
  const invalidBefore = slotAt(network, loan.defaultFrom, "up");
  if (timeAt(network, invalidBefore) > now) {
    throw new YieldLoanError(
      `the loan can be claimed from ${new Date(loan.defaultFrom).toISOString()}`,
    );
  }
  return { invalidBefore };
}
