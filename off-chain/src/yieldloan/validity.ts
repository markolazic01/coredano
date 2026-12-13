// On-chain bounds are slot start times, so opened_at/due come from the rounded slot, not the wall clock.
import { slotAt, timeAt, type NetworkInput } from "@meshsdk/core";

import { YieldLoanError } from "./errors.js";
import { SUBMIT_MARGIN_MS } from "./time.js";

/** How far back a range starts, to absorb clock skew between the wallet and the node. */
export const LAG_MS = 30_000;
/** How long a built transaction stays valid: time to sign and submit. */
export const TTL_MS = 180_000;

/** The tip lags the wall clock, so a third of the forecast horizon is kept back. */
export const usableHorizonMs = (horizonMs: number): number => Math.floor((horizonMs * 2) / 3);

/** The submit margin, capped at half the usable horizon (a devnet's is only minutes). */
export const submitMarginMs = (horizonMs: number): number =>
  Math.min(SUBMIT_MARGIN_MS, Math.floor(usableHorizonMs(horizonMs) / 2));

export interface Range {
  invalidBefore: number | null;
  invalidHereafter: number | null;
  /** The script's lower bound (POSIX ms), or null when open. */
  validFrom: number | null;
  /** The script's (exclusive) upper bound (POSIX ms), or null when open. */
  validTo: number | null;
}

/** The slot range for `[from, until]`, each rounded inward, with the times the script sees. */
export function rangeOf(network: NetworkInput, from: number | null, until: number | null): Range {
  const invalidBefore = from === null ? null : slotAt(network, from, "up");
  const invalidHereafter = until === null ? null : slotAt(network, until, "down");
  return {
    invalidBefore,
    invalidHereafter,
    validFrom: invalidBefore === null ? null : timeAt(network, invalidBefore),
    validTo: invalidHereafter === null ? null : timeAt(network, invalidHereafter),
  };
}

/** A range that starts in the past (by `LAG_MS`) and ends at `until`, checked to leave time. */
export function rangeUntil(
  network: NetworkInput,
  now: number,
  until: number,
  horizonMs: number,
): Range {
  const range = rangeOf(network, now - LAG_MS, Math.min(until, now + usableHorizonMs(horizonMs)));
  if ((range.validTo ?? 0) - now < submitMarginMs(horizonMs)) {
    throw new YieldLoanError("too-late", "too little time is left to sign and submit");
  }
  return range;
}
