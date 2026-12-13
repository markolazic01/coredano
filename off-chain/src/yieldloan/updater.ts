// Price updater decisions (spec/v1.md 4.3, SM-PR04), pure; I/O in src/deploy/price.ts.
import type { PriceRecord } from "./types.js";

/** The median of the quotes, or null with fewer than two (one source is never enough). */
export function medianUsd(quotes: number[]): number | null {
  const valid = quotes.filter((q) => Number.isFinite(q) && q > 0).sort((a, b) => a - b);
  if (valid.length < 2) return null;
  const mid = Math.floor(valid.length / 2);
  const upper = valid[mid] ?? 0;
  return valid.length % 2 === 1 ? upper : ((valid[mid - 1] ?? 0) + upper) / 2;
}

/** 1 ADA = `usd` dollars as a record in principal base units (a USD stablecoin). */
export function recordFromUsd(usd: number, decimals: number, asOf: number): PriceRecord {
  const num = BigInt(Math.round(usd * 10 ** decimals));
  return { num: num > 0n ? num : 1n, den: 1n, asOf };
}

/** How far `next` moved from `current`, in basis points of `current`. */
export function moveBps(current: PriceRecord, next: PriceRecord): number {
  const a = Number(current.num) / Number(current.den);
  const b = Number(next.num) / Number(next.den);
  return a === 0 ? Infinity : (Math.abs(b - a) / a) * 10_000;
}

export type PriceAction =
  { action: "none" } | { action: "apply" } | { action: "propose"; record: PriceRecord };

/** Apply once `next_apply` passed; else propose if moved > `moveBps` or older than `refreshMs`. */
export function priceDecision(
  state: { price: PriceRecord; next: PriceRecord | null; nextApply: number | null },
  quote: PriceRecord | null,
  now: number,
  opts: { moveBps: number; refreshMs: number },
): PriceAction {
  if (state.next !== null) {
    return state.nextApply !== null && now >= state.nextApply
      ? { action: "apply" }
      : { action: "none" };
  }
  if (quote === null) return { action: "none" };
  const due = now - state.price.asOf >= opts.refreshMs;
  return due || moveBps(state.price, quote) > opts.moveBps
    ? { action: "propose", record: quote }
    : { action: "none" };
}
