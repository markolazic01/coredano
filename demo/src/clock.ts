// Demo time (INTERFACES.md section 6): on the devnet "a day" of the term presets is one
// minute, and the loan windows are compressed further so the demo moves in minutes.
// The loan timeline below is spec 4.1 written out, so the demo story and the e2e specs
// can say when each phase starts (tests: clock.test.ts, ids DM-CLK-*).

export type Network = "devnet" | "preview" | "preprod";

export const MINUTE_MS = 60_000;
export const DAY_MS: Record<Network, number> = {
  devnet: MINUTE_MS,
  preview: 86_400_000,
  preprod: 86_400_000,
};
export const TERM_PRESETS_DAYS = [30, 90, 180] as const;
export const RATIO_PRESETS_BPS = [25_000, 30_000, 40_000] as const;

/** The devnet Settings values the demo is deployed with (INTERFACES.md sections 2 and 6). */
export const DEVNET_SETTINGS = {
  minPrincipal: 1_000_000n,
  minDurationMs: 120_000,
  maxDurationMs: 21_900_000,
  repayWindowMs: 60_000,
  graceMs: 60_000,
  noticeMs: 120_000,
  maxValidityMs: 600_000,
  maxPriceAgeMs: 900_000,
  minRatioBps: 25_000,
  maxRatioBps: 50_000,
  treasuryShareBps: 1_000,
} as const;

export interface Clock {
  repayWindowMs: number;
  graceMs: number;
  noticeMs: number;
}

export const DEVNET_CLOCK: Clock = {
  repayWindowMs: DEVNET_SETTINGS.repayWindowMs,
  graceMs: DEVNET_SETTINGS.graceMs,
  noticeMs: DEVNET_SETTINGS.noticeMs,
};

export function termMsForDays(days: number, network: Network): number {
  if (!Number.isInteger(days) || days <= 0)
    throw new RangeError(`${String(days)} is not a term in days`);
  return days * DAY_MS[network];
}

/** The term in whole network days, or null when it is not a whole number of days. */
export function daysForTermMs(termMs: number, network: Network): number | null {
  const days = termMs / DAY_MS[network];
  return Number.isInteger(days) && days > 0 ? days : null;
}

export interface Timeline {
  due: number;
  /** `[repayFrom, claimFrom)` is the repay window plus grace (spec 4.1). */
  repayFrom: number;
  claimFrom: number;
}

/** Due date and windows once `due` is known. */
export function timeline(due: number, clock: Clock): Timeline {
  return { due, repayFrom: due - clock.repayWindowMs, claimFrom: due + clock.graceMs };
}

/** Due at Take (spec 12.6): `opened_at + term` for PayBack and KeepLending; none for Renewable. */
export function dueAtTake(openedAt: number, termMs: number, renewable: boolean): number | null {
  return renewable ? null : openedAt + termMs;
}

/**
 * GiveNotice (spec 12.6, SM-N03): the first period end `opened_at + k × term` (k ≥ 1) at or
 * after `upper + notice`. Notice given 1 ms too late lands on the next period (EC-06).
 */
export function noticeDue(
  openedAt: number,
  termMs: number,
  upper: number,
  noticeMs: number,
): number {
  if (termMs <= 0) throw new RangeError("the term must be positive");
  const earliest = upper + noticeMs;
  const k = Math.max(1, Math.ceil((earliest - openedAt) / termMs));
  return openedAt + k * termMs;
}

/** Renewable without notice: the next period end after `now`, and the last moment to give notice for it. */
export function renewal(
  openedAt: number,
  termMs: number,
  now: number,
  noticeMs: number,
): { nextPeriodEnd: number; noticeBy: number } {
  const k = Math.max(1, Math.floor((now - openedAt) / termMs) + 1);
  const nextPeriodEnd = openedAt + k * termMs;
  return { nextPeriodEnd, noticeBy: nextPeriodEnd - noticeMs };
}

export type ActivePhase = "running" | "before-window" | "repay-window" | "grace" | "claimable";

/** The phase of an Active loan at `now` (INTERFACES.md section 3.1). */
export function activePhase(due: number | null, now: number, clock: Clock): ActivePhase {
  if (due === null) return "running";
  const t = timeline(due, clock);
  if (now < t.repayFrom) return "before-window";
  if (now < t.due) return "repay-window";
  if (now < t.claimFrom) return "grace";
  return "claimable";
}

/** "30 days" on preprod, "30 days (30 min)" on the devnet: what the demo says aloud. */
export function termWords(termMs: number, network: Network): string {
  const days = daysForTermMs(termMs, network);
  const minutes = termMs / MINUTE_MS;
  const real = Number.isInteger(minutes) ? `${String(minutes)} min` : `${String(termMs / 1000)} s`;
  if (network !== "devnet") return days === null ? real : `${String(days)} days`;
  return days === null ? real : `${String(days)} days (${real})`;
}
