// The ADA price history behind the price sheet and the wallet sparkline. It is context only:
// the app's current price is always the protocol price from the API (spec/v1.md).
// Data: docs/v1/backtest/ada_daily.json (Binance daily closes), shipped downsampled as the
// static asset public/data/ada-daily.json (regenerate: WRITE_ADA_ASSET=1 npx vitest run adaHistory, then
// npx prettier --write public/data).
import { z } from "zod";

export const ADA_SOURCE = "Binance daily close, ADA/USDT";
/** Served from public/, fetched only when a screen shows the history. */
export const ADA_ASSET_PATH = "data/ada-daily.json";
const DAY_MS = 86_400_000;

/** [UTC day number since 1970-01-01, close in USD]. */
export type DayClose = readonly [day: number, close: number];

export interface AdaHistory {
  source: string;
  points: DayClose[];
}

const Schema = z.object({
  source: z.string(),
  points: z.array(z.tuple([z.number().int(), z.number().positive()])).min(2),
});

/** Parses the asset; throws on a wrong shape or days out of order. */
export function parseAdaHistory(json: unknown): AdaHistory {
  const { source, points } = Schema.parse(json);
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (prev && cur && cur[0] <= prev[0])
      throw new Error("ADA history days must increase");
  }
  return { source, points };
}

/**
 * The shipped asset from the raw daily closes: every day of the last `dailyDays`, every
 * `step`-th day before that (counted back from the last day, so the joins line up), closes
 * rounded to 4 decimals. The first day is always kept, so "All" starts where the data does.
 */
export function downsample(
  raw: readonly (readonly [number, number])[],
  dailyDays = 400,
  step = 7,
): DayClose[] {
  const last = raw[raw.length - 1];
  if (!last) return [];
  const out: DayClose[] = [];
  raw.forEach(([day, close], i) => {
    const back = last[0] - day;
    if (i === 0 || back < dailyDays || back % step === 0)
      out.push([day, Math.round(close * 10_000) / 10_000]);
  });
  return out;
}

export interface Range {
  id: "30D" | "90D" | "1Y" | "All";
  days: number;
  name: string;
}

export const RANGES: readonly Range[] = [
  { id: "30D", days: 30, name: "30 days" },
  { id: "90D", days: 90, name: "90 days" },
  { id: "1Y", days: 365, name: "1 year" },
  { id: "All", days: Number.POSITIVE_INFINITY, name: "all time" },
];

/** The closes inside the last `days` days, counted back from the latest close. */
export function sliceRange(points: DayClose[], days: number): DayClose[] {
  const last = points[points.length - 1];
  if (!last) return [];
  return points.filter((p) => p[0] > last[0] - days);
}

export const dayToMs = (day: number): number => day * DAY_MS;

/** "12 Dec 2026" (long) or "12 Dec" / "2026" for axis ticks (UTC). */
export function formatDay(
  day: number,
  style: "long" | "short" | "year",
): string {
  const opts: Intl.DateTimeFormatOptions =
    style === "long"
      ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
      : style === "year"
        ? { year: "numeric", timeZone: "UTC" }
        : { day: "numeric", month: "short", timeZone: "UTC" };
  return new Date(dayToMs(day)).toLocaleDateString("en-GB", opts);
}

/** "$0.4512": closes under $10 get 4 decimals, the rest 2. */
export const formatUsd = (v: number): string => `$${v.toFixed(v < 10 ? 4 : 2)}`;

/** Percent change from the first close to the last, signed: "+4.2%", "−3.0%". */
export function changeText(points: DayClose[]): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return "";
  const pct = (last[1] / first[1] - 1) * 100;
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}

export interface ChartFrame {
  width: number;
  height: number;
  top: number;
}

export interface ChartGeometry {
  x: (day: number) => number;
  y: (close: number) => number;
  line: string;
  area: string;
  /** four horizontal gridlines with their price labels */
  grid: { y: number; label: string }[];
  /** four date ticks along the bottom: start, two inner, end */
  ticks: { x: number; label: string; anchor: "start" | "middle" | "end" }[];
}

/**
 * Pure geometry for a line chart of closes: an 8% padded price scale (never below 0), the
 * path, the area under it, gridlines and date ticks. One axis only (dataviz skill).
 */
export function chartGeometry(
  points: DayClose[],
  frame: ChartFrame,
  tickStyle: "short" | "year" = "short",
): ChartGeometry {
  const { width: W, height: H, top: T } = frame;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last)
    return { x: () => 0, y: () => 0, line: "", area: "", grid: [], ticks: [] };
  const vs = points.map((p) => p[1]);
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  const pad = (hi - lo) * 0.08 || 0.01;
  lo = Math.max(0, lo - pad);
  hi = hi + pad;
  const d0 = first[0];
  const d1 = last[0];
  const x = (d: number) => ((d - d0) / (d1 - d0 || 1)) * W;
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * H;
  const line = points
    .map(
      (p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`,
    )
    .join("");
  const area = `${line}L${String(W)} ${String(T + H)}L0 ${String(T + H)}Z`;
  const dp = hi - lo > 0.5 ? 2 : 3;
  const grid = [0, 1, 2, 3].map((i) => {
    const v = lo + ((hi - lo) * (i + 0.5)) / 4;
    return { y: y(v), label: `$${v.toFixed(dp)}` };
  });
  const ticks = [0, 1, 2, 3].map((i) => {
    const d = Math.round(d0 + ((d1 - d0) * i) / 3);
    const anchor: "start" | "middle" | "end" =
      i === 0 ? "start" : i === 3 ? "end" : "middle";
    return { x: x(d), label: formatDay(d, tickStyle), anchor };
  });
  return { x, y, line, area, grid, ticks };
}

/** The index of the close nearest to `day` (the crosshair snaps to data). */
export function nearestIndex(points: DayClose[], day: number): number {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  points.forEach((p, i) => {
    const d = Math.abs(p[0] - day);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

/** An SVG path of the closes fitted into w x h with a 1-2px inset; flat data draws mid-height. */
export function sparkPath(closes: number[], w: number, h: number): string {
  if (closes.length < 2) return "";
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const span = hi - lo;
  const n = closes.length - 1;
  return closes
    .map((v, i) => {
      const px = 1 + (i / n) * (w - 2);
      const py = span === 0 ? h / 2 : 2 + (1 - (v - lo) / span) * (h - 4);
      return `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join("");
}

/** Up to `n` evenly spaced closes (first and last kept): the chart's screen-reader table. */
export function sample(points: DayClose[], n: number): DayClose[] {
  if (points.length <= n) return points;
  const out: DayClose[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[Math.round((i * (points.length - 1)) / (n - 1))];
    if (p) out.push(p);
  }
  return out;
}

/** Fetches and parses the shipped asset. */
export async function loadAdaHistory(
  base: string = import.meta.env.BASE_URL,
): Promise<AdaHistory> {
  const res = await fetch(`${base}${ADA_ASSET_PATH}`);
  if (!res.ok) throw new Error(`ADA history: HTTP ${String(res.status)}`);
  return parseAdaHistory(await res.json());
}
