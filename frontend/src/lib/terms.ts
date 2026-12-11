// Loan terms (UX_SPEC.md section 6): four presets, a custom date clamped to the
// Settings bounds, and devnet-only demo terms.
import type { Network } from "./env";

export const DAY_MS = 86_400_000;

export interface TermPreset {
  id: string;
  /** chip label: "3 mo" */
  label: string;
  /** sentence form: "3 months" */
  words: string;
  ms: number;
  /** the lender's default loan size for this term */
  defaultLoanSizePct: number;
}

const MONTHS: TermPreset[] = [
  {
    id: "1m",
    label: "1 mo",
    words: "1 month",
    ms: 30 * DAY_MS,
    defaultLoanSizePct: 45,
  },
  {
    id: "3m",
    label: "3 mo",
    words: "3 months",
    ms: 91 * DAY_MS,
    defaultLoanSizePct: 40,
  },
  {
    id: "6m",
    label: "6 mo",
    words: "6 months",
    ms: 182 * DAY_MS,
    defaultLoanSizePct: 35,
  },
  {
    id: "12m",
    label: "12 mo",
    words: "12 months",
    ms: 365 * DAY_MS,
    defaultLoanSizePct: 30,
  },
];

const DEMO: TermPreset[] = [
  {
    id: "5min",
    label: "5 min",
    words: "5 minutes",
    ms: 5 * 60_000,
    defaultLoanSizePct: 40,
  },
  {
    id: "30min",
    label: "30 min",
    words: "30 minutes",
    ms: 30 * 60_000,
    defaultLoanSizePct: 40,
  },
];

export interface TermBounds {
  minDurationMs: number;
  maxDurationMs: number;
}

const inBounds = (ms: number, b: TermBounds) =>
  ms >= b.minDurationMs && ms <= b.maxDurationMs;

/** The month presets the Settings bounds allow; with `demo` on a devnet, minute terms first. */
export function termPresets(
  network: Network,
  bounds: TermBounds,
  demo = false,
): TermPreset[] {
  const extra = network === "devnet" && demo ? DEMO : [];
  return [...extra, ...MONTHS].filter((t) => inBounds(t.ms, bounds));
}

/** The preset closest to `ms` (log distance), for labels and defaults. */
export function nearestPreset(ms: number): TermPreset {
  return MONTHS.reduce((best, t) =>
    Math.abs(Math.log(ms / t.ms)) < Math.abs(Math.log(ms / best.ms)) ? t : best,
  );
}

/** Default lender loan size for any term: the nearest preset's. */
export const defaultLoanSize = (ms: number): number =>
  nearestPreset(ms).defaultLoanSizePct;

/** "6 mo" for presets, "45 d", "5 min" or "2 h" otherwise. */
export function termLabel(ms: number): string {
  const preset = [...MONTHS, ...DEMO].find((t) => t.ms === ms);
  if (preset) return preset.label;
  if (ms >= DAY_MS) return `${String(Math.round(ms / DAY_MS))} d`;
  if (ms >= 3_600_000) return `${String(Math.round(ms / 3_600_000))} h`;
  return `${String(Math.max(1, Math.round(ms / 60_000)))} min`;
}

/** "6 months", "45 days", "5 minutes". */
export function termWords(ms: number): string {
  const preset = [...MONTHS, ...DEMO].find((t) => t.ms === ms);
  if (preset) return preset.words;
  const plural = (n: number, unit: string) =>
    `${String(n)} ${unit}${n === 1 ? "" : "s"}`;
  if (ms >= DAY_MS) return plural(Math.round(ms / DAY_MS), "day");
  if (ms >= 3_600_000) return plural(Math.round(ms / 3_600_000), "hour");
  return plural(Math.max(1, Math.round(ms / 60_000)), "minute");
}

/**
 * A custom term from a picked end date, clamped to the Settings bounds. Null
 * when the date is unreadable.
 */
export function customTerm(
  endDate: string,
  now: number,
  bounds: TermBounds,
): number | null {
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(end)) return null;
  const ms = Math.round((end - now) / DAY_MS) * DAY_MS;
  return Math.min(bounds.maxDurationMs, Math.max(bounds.minDurationMs, ms));
}

/** yyyy-mm-dd of `now + ms`, for the date input's min and max. */
export function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
