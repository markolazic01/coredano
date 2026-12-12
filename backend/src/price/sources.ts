// ADA/USD quotes for the price updater (spec 4.3): the median of at least two public sources,
// or, on the devnet and offline, a fixed price (PRICE_FIXED_USD) so runs are deterministic.
import { z } from "zod";
import type { Fetch } from "../chain/blockfrost.js";
import type { PriceRecord } from "../domain.js";

export type SourceName = "coingecko" | "binance" | "kraken";
export interface Quote {
  source: SourceName | "fixed";
  usd: number;
}

const positive = z.coerce.number().positive();

/** Each source: its URL and how to read the ADA price in USD (USDT for Binance) from its answer. */
export const SOURCES: Record<SourceName, { url: string; read: (json: unknown) => number }> = {
  coingecko: {
    url: "https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd",
    read: (json) => z.object({ cardano: z.object({ usd: positive }) }).parse(json).cardano.usd,
  },
  binance: {
    url: "https://api.binance.com/api/v3/ticker/price?symbol=ADAUSDT",
    read: (json) => z.object({ price: positive }).parse(json).price,
  },
  kraken: {
    url: "https://api.kraken.com/0/public/Ticker?pair=ADAUSD",
    read: (json) => {
      const body = z
        .object({
          error: z.array(z.string()).max(0),
          result: z.record(z.string(), z.object({ c: z.tuple([positive, z.unknown()]) })),
        })
        .parse(json);
      const [pair] = Object.values(body.result);
      if (pair === undefined) throw new Error("kraken: no pair in the answer");
      return pair.c[0];
    },
  },
};

export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError("median of nothing");
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? hi : ((sorted[mid - 1] ?? 0) + hi) / 2;
}

export const MIN_SOURCES = 2;

/**
 * The ADA price in USD: `fixedUsd` when set (devnet switch), else the median of the sources that
 * answered, refused unless at least two did (SM-PR04: one source only must fail).
 */
export async function quoteAdaUsd(opts: {
  sources: SourceName[];
  fixedUsd: number | null;
  fetch: Fetch;
  timeoutMs?: number;
}): Promise<{ usd: number; quotes: Quote[] }> {
  if (opts.fixedUsd !== null) {
    return { usd: opts.fixedUsd, quotes: [{ source: "fixed", usd: opts.fixedUsd }] };
  }
  const settled = await Promise.allSettled(
    opts.sources.map(async (name): Promise<Quote> => {
      const source = SOURCES[name];
      const res = await opts.fetch(source.url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      if (!res.ok) throw new Error(`${name} answered ${String(res.status)}`);
      return { source: name, usd: source.read(await res.json()) };
    }),
  );
  const quotes = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
  if (quotes.length < MIN_SOURCES) {
    throw new Error(
      `only ${String(quotes.length)} of ${String(opts.sources.length)} price sources answered; need ${String(MIN_SOURCES)}`,
    );
  }
  return { usd: median(quotes.map((q) => q.usd)), quotes };
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));

/**
 * A price record from a USD price: 1 ADA = `usd` whole principal units (a dollar stablecoin), so
 * `num / den` smallest units, to a micro-dollar, reduced.
 */
export function recordFromUsd(usd: number, decimals: number, asOf: number): PriceRecord {
  const micro = BigInt(Math.round(usd * 1_000_000));
  if (micro <= 0n) throw new RangeError("price must be positive");
  let num = micro * 10n ** BigInt(decimals);
  let den = 1_000_000n;
  const g = gcd(num, den);
  num /= g;
  den /= g;
  return { num, den, asOf };
}
