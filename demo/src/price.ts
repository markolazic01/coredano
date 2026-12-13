// The demo's price record (spec 4.3): seeded, kept fresh, or set on demand; rules DM-PRC-* (price.test.ts).
import type { PriceView } from "./api.js";
import { DEVNET_SETTINGS } from "./clock.js";

export interface PriceRecord {
  num: bigint;
  den: bigint;
  asOf: number;
}

/** INTERFACES.md section 6: 0.01 to 100 USD per ADA, in tUSDC units (6 decimals). */
export const DEVNET_PRICE_BOUNDS = {
  min: { num: 10_000n, den: 1n },
  max: { num: 100_000_000n, den: 1n },
};
/** Republish the same value this often so Take never meets a stale price (max age is 15 min). */
export const REFRESH_MS = 300_000;
/** Used when the backend has no price and DEMO_PRICE_USD is blank (offline demo). */
export const FALLBACK_USD = 0.45;

export class PriceError extends Error {
  override name = "PriceError";
}

/** 1 ADA = `usd` dollars → `num/den` smallest principal units per ADA (DM-PRC-01). */
export function recordFor(usd: number, decimals: number, asOf: number): PriceRecord {
  if (!Number.isFinite(usd) || usd <= 0) throw new PriceError(`${String(usd)} is not a price`);
  const den = 1_000n;
  const num = BigInt(Math.round(usd * 10 ** decimals * 1_000));
  const record = { num, den, asOf };
  if (!withinBounds(record))
    throw new PriceError(`$${String(usd)} per ADA is outside the Settings bounds`);
  return record;
}

export function withinBounds(
  r: Pick<PriceRecord, "num" | "den">,
  b = DEVNET_PRICE_BOUNDS,
): boolean {
  if (r.num <= 0n || r.den <= 0n) return false;
  return r.num * b.min.den >= b.min.num * r.den && r.num * b.max.den <= b.max.num * r.den;
}

/** USD per ADA of a record (human units). */
export const usdOf = (r: Pick<PriceRecord, "num" | "den">, decimals = 6): number =>
  Number(r.num) / Number(r.den) / 10 ** decimals;

export type PriceAction =
  | { kind: "seed"; record: PriceRecord }
  | { kind: "set"; record: PriceRecord }
  | { kind: "refresh"; record: PriceRecord }
  | { kind: "none" };

/** The keeper's next action (DM-PRC-02); `target` null keeps the current value. */
export function priceAction(
  current: Pick<PriceView, "num" | "den" | "asOf"> | null,
  now: number,
  target: Pick<PriceRecord, "num" | "den"> | null,
  fallback: Pick<PriceRecord, "num" | "den">,
  refreshMs = REFRESH_MS,
): PriceAction {
  if (current === null) return { kind: "seed", record: { ...(target ?? fallback), asOf: now } };
  const num = BigInt(current.num);
  const den = BigInt(current.den);
  if (target !== null && num * target.den !== target.num * den) {
    return { kind: "set", record: { ...target, asOf: now } };
  }
  if (now - current.asOf >= refreshMs) return { kind: "refresh", record: { num, den, asOf: now } };
  return { kind: "none" };
}

/** A record that is already stale for Take: `as_of` more than `max_price_age_ms` ago (EC-01). */
export function staleRecord(
  r: Pick<PriceRecord, "num" | "den">,
  now: number,
  maxAgeMs: number = DEVNET_SETTINGS.maxPriceAgeMs,
): PriceRecord {
  return { ...r, asOf: now - maxAgeMs - 60_000 };
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Spec 4.1 Take: `max(floor, ceil(principal × ratio × 1e6 × den / (10000 × num)))` (DM-PRC-03). */
export function collateralFor(
  principal: bigint,
  ratioBps: number,
  minCollateralLovelace: bigint,
  price: Pick<PriceRecord, "num" | "den">,
): bigint {
  if (price.num <= 0n || price.den <= 0n) throw new PriceError("price must be positive");
  const atPrice = ceilDiv(
    principal * BigInt(ratioBps) * 1_000_000n * price.den,
    10_000n * price.num,
  );
  return atPrice > minCollateralLovelace ? atPrice : minCollateralLovelace;
}

/** What a demo or e2e spec asks the keeper for (`<runDir>/price-target.json`). */
export interface KeeperTarget {
  usd: number | null;
  /** Publish a record that is already too old for Take, and keep it so (EC-01). */
  stale: boolean;
}

/** Reads the target file's JSON; anything malformed means "no target" (DM-PRC-04). */
export function parseTarget(raw: unknown): KeeperTarget {
  if (typeof raw !== "object" || raw === null) return { usd: null, stale: false };
  const r = raw as Record<string, unknown>;
  const usd = typeof r.usd === "number" && Number.isFinite(r.usd) && r.usd > 0 ? r.usd : null;
  return { usd, stale: r.stale === true };
}

/** The side-by-side price keeper (DM-PRC-04): the only price writer, so e2e specs and refresh never race on the price UTxO. */
export function keeperAction(
  current: Pick<PriceView, "num" | "den" | "asOf"> | null,
  now: number,
  target: KeeperTarget,
  decimals: number,
  maxAgeMs: number = DEVNET_SETTINGS.maxPriceAgeMs,
): PriceAction {
  const fallback = recordFor(FALLBACK_USD, decimals, now);
  const wanted = target.usd === null ? null : recordFor(target.usd, decimals, now);
  if (target.stale) {
    const value =
      wanted ??
      (current === null ? fallback : { num: BigInt(current.num), den: BigInt(current.den) });
    const isStale = current !== null && now - current.asOf > maxAgeMs;
    const sameValue =
      current !== null && BigInt(current.num) * value.den === value.num * BigInt(current.den);
    return isStale && sameValue
      ? { kind: "none" }
      : { kind: "set", record: staleRecord(value, now, maxAgeMs) };
  }
  if (current !== null && now - current.asOf > maxAgeMs) {
    return {
      kind: "refresh",
      record: { ...(wanted ?? { num: BigInt(current.num), den: BigInt(current.den) }), asOf: now },
    };
  }
  return priceAction(current, now, wanted, fallback);
}
