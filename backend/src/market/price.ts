import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Fetch } from "../chain/blockfrost.js";
import { ApiError } from "../http/errors.js";
import type { Logger } from "../logger.js";

export interface PricePoint {
  /** POSIX ms. */
  t: number;
  usd: number;
}

export interface PriceServiceOptions {
  fetch: Fetch;
  /** Where each series is saved, so a demo without internet still has prices. */
  cacheDir: string;
  logger: Logger;
  now?: () => number;
  ttlMs?: number;
  baseUrl?: string;
  /** Give up on CoinGecko after this long; the cached series is served instead. */
  timeoutMs?: number;
}

interface Entry {
  fetchedAt: number;
  points: PricePoint[];
}

const COINGECKO = "https://api.coingecko.com/api/v3";
const FIVE_MINUTES = 5 * 60 * 1000;

const marketChartSchema = z.object({
  prices: z.array(z.tuple([z.number(), z.number().nonnegative()])).min(1),
});
const entrySchema = z.object({
  fetchedAt: z.number(),
  points: z.array(z.object({ t: z.number(), usd: z.number() })),
});

/** ADA/USD from CoinGecko: cached in memory for five minutes and on disk indefinitely. */
export class PriceService {
  private readonly memory = new Map<number, Entry>();
  private readonly inflight = new Map<number, Promise<PricePoint[]>>();
  private latestUsd: number | null = null;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly baseUrl: string;

  constructor(private readonly options: PriceServiceOptions) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? FIVE_MINUTES;
    this.baseUrl = options.baseUrl ?? COINGECKO;
  }

  /** The most recent price seen, from any series; never blocks on the network. */
  latest(): number | null {
    return this.latestUsd;
  }

  /** Loads saved series so `latest()` answers before the first fetch. */
  warm(days: number[]): void {
    for (const d of days) this.fromDisk(d);
  }

  async history(days: number): Promise<PricePoint[]> {
    const cached = this.memory.get(days) ?? this.fromDisk(days);
    if (cached && this.now() - cached.fetchedAt < this.ttlMs) return cached.points;
    const pending = this.inflight.get(days);
    if (pending) return pending;
    const request = this.fetchSeries(days, cached).finally(() => this.inflight.delete(days));
    this.inflight.set(days, request);
    return request;
  }

  private async fetchSeries(days: number, stale: Entry | null): Promise<PricePoint[]> {
    try {
      const url = `${this.baseUrl}/coins/cardano/market_chart?vs_currency=usd&days=${String(days)}`;
      const res = await this.options.fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
      });
      if (!res.ok) throw new Error(`CoinGecko answered ${String(res.status)}`);
      const parsed = marketChartSchema.safeParse(await res.json());
      if (!parsed.success) throw new Error("CoinGecko: unexpected response shape");
      const entry = {
        fetchedAt: this.now(),
        points: parsed.data.prices.map(([t, usd]) => ({ t, usd })),
      };
      this.remember(days, entry);
      this.toDisk(days, entry);
      return entry.points;
    } catch (err) {
      this.options.logger.warn({ err: (err as Error).message, days }, "ADA price fetch failed");
      if (stale) return stale.points;
      throw new ApiError(503, "price_unavailable", "ADA price unavailable and nothing cached");
    }
  }

  private remember(days: number, entry: Entry): void {
    this.memory.set(days, entry);
    const last = entry.points.at(-1);
    if (last) this.latestUsd = last.usd;
  }

  private file(days: number): string {
    return join(this.options.cacheDir, `ada-price-${String(days)}d.json`);
  }

  private fromDisk(days: number): Entry | null {
    const path = this.file(days);
    if (!existsSync(path)) return null;
    try {
      const entry = entrySchema.parse(JSON.parse(readFileSync(path, "utf8")));
      this.remember(days, entry);
      return entry;
    } catch {
      this.options.logger.warn({ days }, "ignoring a corrupt ADA price cache file");
      return null;
    }
  }

  private toDisk(days: number, entry: Entry): void {
    try {
      mkdirSync(this.options.cacheDir, { recursive: true });
      writeFileSync(this.file(days), JSON.stringify(entry));
    } catch (err) {
      this.options.logger.warn(
        { err: (err as Error).message },
        "could not save the ADA price cache",
      );
    }
  }
}
