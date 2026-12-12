// Terms in the network's days (INTERFACES.md section 6): presets come from
// GET /api/config; on the devnet a "day" is one minute.
import type { EndOfTerm } from "./api/schemas";

export const DAY_MS = 86_400_000;
export const DEVNET_DAY_MS = 60_000;

/** True when the network compresses days (devnet): screens then say so. */
export const compressedDays = (dayMs: number): boolean => dayMs !== DAY_MS;

/** "30 days" (or "1 day"). */
export function daysWords(days: number): string {
  return `${String(days)} day${days === 1 ? "" : "s"}`;
}

/** A term in the network's days, rounded; "2 days", or "90 min" when not a whole day count on a compressed network. */
export function termWords(termMs: number, dayMs: number): string {
  const days = termMs / dayMs;
  if (Number.isInteger(days)) return daysWords(days);
  if (termMs >= DAY_MS) return daysWords(Math.round(termMs / DAY_MS));
  if (termMs >= 3_600_000) {
    const h = Math.round(termMs / 3_600_000);
    return `${String(h)} hour${h === 1 ? "" : "s"}`;
  }
  const m = Math.max(1, Math.round(termMs / 60_000));
  return `${String(m)} minute${m === 1 ? "" : "s"}`;
}

/** Chip label: "30 d". */
export function termChip(termMs: number, dayMs: number): string {
  const days = termMs / dayMs;
  return Number.isInteger(days)
    ? `${String(days)} d`
    : termWords(termMs, dayMs);
}

/** Whole network days of a term, or null. */
export function termDaysOf(termMs: number, dayMs: number): number | null {
  const d = termMs / dayMs;
  return Number.isInteger(d) ? d : null;
}

export const END_TEXT: Record<EndOfTerm["kind"], string> = {
  payBack: "Pay back",
  keepLending: "Keep lending",
  renewable: "Renewable",
};

/** yyyy-mm-dd of a moment, for date inputs (UTC). */
export function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** A date input's value to the end of that day (UTC), or null when unreadable. */
export function endOfDay(value: string): number | null {
  const t = Date.parse(`${value}T23:59:59Z`);
  return Number.isFinite(t) ? t : null;
}
