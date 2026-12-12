// Time: presets, due dates, windows and phases (spec/v1.md section 4.1,
// INTERFACES.md sections 3.2 and 6). Pure functions of a datum and a clock.
import type { ActiveDatum, LoanTerms, Network, Phase, PositionDatum } from "./types.js";

/** Presets of the app, in network days (INTERFACES.md section 6). */
export const TERM_PRESETS_DAYS = [30, 90, 180] as const;
export const RATIO_PRESETS_BPS = [25_000, 30_000, 40_000] as const;

/**
 * The least time a built transaction must have left before its deadline, so it can still be
 * signed and land (stage 1 rule, unchanged).
 */
export const SUBMIT_MARGIN_MS = 60_000;

/** What "a day" means for presets: a minute on the devnet. */
export const dayMs = (network: Network): number => (network === "devnet" ? 60_000 : 86_400_000);

export const termMsForDays = (days: number, network: Network): number => days * dayMs(network);

/** `opened_at + term_ms`; none for a renewable loan until notice (spec 4.1, Due date). */
export function dueAtTake(
  terms: Pick<LoanTerms, "end" | "termMs">,
  openedAt: number,
): number | null {
  return terms.end.kind === "renewable" ? null : openedAt + terms.termMs;
}

const dueOf = (d: PositionDatum): number | null => (d.state === "active" ? d.due : null);

/** `[due - repay_window_ms, due + grace_ms)`, or null without a due date. */
export function repayWindow(d: PositionDatum): { from: number; to: number } | null {
  const due = dueOf(d);
  if (d.state !== "active" || due === null) return null;
  return { from: due - d.clock.repayWindowMs, to: due + d.clock.graceMs };
}

/** `due + grace_ms`: claiming opens here (inclusive). */
export function claimFrom(d: PositionDatum): number | null {
  const due = dueOf(d);
  return d.state === "active" && due !== null ? due + d.clock.graceMs : null;
}

/** The first `opened_at + k × term_ms` (k >= 1) at or after `t`. */
function periodEndFrom(d: ActiveDatum, t: number): number {
  const k = Math.max(1, Math.ceil((t - d.openedAt) / d.terms.termMs));
  return d.openedAt + k * d.terms.termMs;
}

/** A running renewable loan's next period end after `now`; null otherwise. */
export function nextPeriodEnd(d: PositionDatum, now: number): number | null {
  if (d.state !== "active" || d.terms.end.kind !== "renewable" || d.due !== null) return null;
  return periodEndFrom(d, now + 1);
}

/**
 * The `due` GiveNotice sets with validity upper bound `upperBound`: the first period end at or
 * after `upperBound + notice_ms` (spec 12.6, SM-N03). One millisecond late lands on the next
 * period (EC-06).
 */
export function noticeDue(d: PositionDatum, upperBound: number): number {
  if (d.state !== "active") throw new RangeError("only an Active loan takes notice");
  return periodEndFrom(d, upperBound + d.clock.noticeMs);
}

/** "Renews on [nextPeriodEnd]; give notice by [noticeBy]" (PositionView.renewal). */
export function renewalOf(
  d: PositionDatum,
  now: number,
): { nextPeriodEnd: number; noticeBy: number } | null {
  const next = nextPeriodEnd(d, now);
  if (next === null || d.state !== "active") return null;
  const reachable = noticeDue(d, now);
  return { nextPeriodEnd: next, noticeBy: reachable - d.clock.noticeMs };
}

/** Where a position stands at `now` (INTERFACES.md section 3.1). */
export function phaseOf(d: PositionDatum, now: number): Phase {
  switch (d.state) {
    case "offer":
      return now < d.expiresAt ? "waiting" : "expired";
    case "ended":
      return "ended";
    case "active": {
      if (d.due === null) return "running";
      if (now < d.due - d.clock.repayWindowMs) return "before-window";
      if (now < d.due) return "repay-window";
      if (now < d.due + d.clock.graceMs) return "grace";
      return "claimable";
    }
  }
}
