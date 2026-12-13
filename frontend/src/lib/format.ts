// Formatting at the edge: amounts stay bigint base units everywhere else.

function groupDigits(n: bigint): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Base units to a decimal string with at most `maxFraction` digits, trimmed. */
export function formatUnits(
  amount: bigint,
  decimals: number,
  maxFraction = 2,
): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const shown = Math.min(maxFraction, decimals);
  const step = 10n ** BigInt(decimals - shown);
  const rounded = (abs + step / 2n) / step; // round half up at the last shown digit
  const whole = rounded / 10n ** BigInt(shown);
  const frac = (rounded % 10n ** BigInt(shown))
    .toString()
    .padStart(shown, "0")
    .replace(/0+$/, "");
  return `${negative ? "-" : ""}${groupDigits(whole)}${frac ? `.${frac}` : ""}`;
}

export function formatAda(lovelace: bigint, maxFraction = 2): string {
  return `${formatUnits(lovelace, 6, maxFraction)} ADA`;
}

export function formatToken(
  amount: bigint,
  decimals: number,
  ticker: string,
): string {
  return `${formatUnits(amount, decimals)} ${ticker}`;
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function shortAddress(address: string): string {
  return address.length <= 20
    ? address
    : `${address.slice(0, 12)}…${address.slice(-6)}`;
}

/** Token units typed by a person ("12.5") to base units; null unless a positive amount. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(text.trim());
  if (!m) return null;
  const fracText = m[2] ?? "";
  if (fracText.length > decimals) return null;
  const frac = fracText.padEnd(decimals, "0");
  const value =
    BigInt(m[1] ?? "0") * 10n ** BigInt(decimals) +
    BigInt(frac === "" ? "0" : frac);
  return value > 0n ? value : null;
}

/** "3 Mar" (UTC). */
export function formatDayMonth(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** "3–10 Mar 2027", "28 Feb – 7 Mar 2027", "28 Dec 2026 – 4 Jan 2027" (UX_SPEC.md: dates, not durations). */
export function formatDateRange(from: number, to: number): string {
  const a = new Date(from);
  const b = new Date(to);
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  if (sameYear && a.getUTCMonth() === b.getUTCMonth()) {
    if (a.getUTCDate() === b.getUTCDate()) return formatDate(to);
    return `${String(a.getUTCDate())}–${formatDate(to)}`;
  }
  return sameYear
    ? `${formatDayMonth(from)} – ${formatDate(to)}`
    : `${formatDate(from)} – ${formatDate(to)}`;
}

/** The repay window inside a sentence: "on 9 Feb 2027", "between 3 and 10 Mar 2027", "between 28 Feb and 7 Mar 2027". */
export function formatWindow(from: number, to: number): string {
  const a = new Date(from);
  const b = new Date(to);
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  const sameMonth = sameYear && a.getUTCMonth() === b.getUTCMonth();
  if (sameMonth && a.getUTCDate() === b.getUTCDate())
    return `on ${formatDate(to)}`;
  if (sameMonth)
    return `between ${String(a.getUTCDate())} and ${formatDate(to)}`;
  return `between ${sameYear ? formatDayMonth(from) : formatDate(from)} and ${formatDate(to)}`;
}

/** Whole units with grouping, no decimals: "3,571". */
export function formatWhole(amount: bigint, decimals: number): string {
  return formatUnits(amount, decimals, 0);
}

/** "3 d", "5 h", "40 min", "45 s": time left until `at` (seconds under 2 minutes: devnet windows are 1 minute). */
export function formatLeft(at: number, now: number): string {
  const ms = Math.max(0, at - now);
  if (ms >= 86_400_000) return `${String(Math.floor(ms / 86_400_000))} d`;
  if (ms >= 3_600_000) return `${String(Math.floor(ms / 3_600_000))} h`;
  if (ms >= 120_000) return `${String(Math.ceil(ms / 60_000))} min`;
  return `${String(Math.ceil(ms / 1_000))} s`;
}

/**
 * A moment on a screen. Real networks: "11 Dec 2026". A compressed devnet
 * (1 day = 1 minute) needs the time: "11 Dec, 14:32 UTC" (no seconds, owner decision 12 Dec).
 */
export function formatWhen(ms: number, dayMs = 86_400_000): string {
  if (dayMs >= 86_400_000) return formatDate(ms);
  return `${formatDayMonth(ms)}, ${clockFor(ms, dayMs)} UTC`;
}

const two = (n: number) => String(n).padStart(2, "0");
/** "14:32" (UTC). */
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};

const MINUTE = 60_000;
/** Down to the minute, everywhere: one moment always reads the same (it read 13:07 in the
 * header and 13:08 in the timeline when the window's start rounded up), and a shown deadline is
 * never later than the real one. A start shown early is harmless: the action stays disabled. */
const floorMinute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;
const clockFor = (ms: number, dayMs: number) =>
  dayMs >= 3_600_000 ? clock(ms) : clock(floorMinute(ms));

/**
 * A window as one value: "12 Dec, 21:42–21:44 UTC" on a devnet, "3–10 Mar 2027" on a real
 * network. On the devnet the start rounds up and the end down to the minute, so the shown
 * window is always inside the real one.
 */
export function formatSpan(
  from: number,
  to: number,
  dayMs = 86_400_000,
): string {
  if (dayMs >= 86_400_000) return formatDateRange(from, to);
  const a = floorMinute(from);
  const b = Math.max(floorMinute(to), a);
  return formatDayMonth(a) === formatDayMonth(b)
    ? `${formatDayMonth(a)}, ${clockFor(a, dayMs)}–${clockFor(b, dayMs)} UTC`
    : `${formatWhen(a, dayMs)} – ${formatWhen(b, dayMs)}`;
}

/** "in 12 days", "in 5 hours", "in 3 minutes". */
export function formatIn(at: number, now: number): string {
  const ms = Math.max(0, at - now);
  const plural = (n: number, unit: string) =>
    `in ${String(n)} ${unit}${n === 1 ? "" : "s"}`;
  if (ms >= 86_400_000) return plural(Math.ceil(ms / 86_400_000), "day");
  if (ms >= 3_600_000) return plural(Math.ceil(ms / 3_600_000), "hour");
  if (ms >= 120_000) return plural(Math.ceil(ms / 60_000), "minute");
  return plural(Math.max(1, Math.ceil(ms / 1_000)), "second");
}

/** A stake pool for people: "LEAF · pool1yiel…0000". */
export function poolLabel(
  pools: { id: string; hex: string; ticker: string | null }[],
  id: string | null,
): string {
  if (id === null) return "none";
  const p = pools.find((x) => x.id === id || x.hex === id);
  const short = `${id.slice(0, 9)}…${id.slice(-4)}`;
  return p?.ticker ? `${p.ticker} · ${short}` : short;
}
