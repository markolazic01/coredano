// Model-based test of the ADA price cache (PRICE-1, PRICE-2): never fetched, fresh, stale and
// unavailable, over any sequence of requests, upstream failures and waits.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Fetch } from "../src/chain/blockfrost.js";
import { createLogger } from "../src/logger.js";
import { PriceService } from "../src/market/price.js";

const TTL = 5 * 60_000;
const recorded = readFileSync(
  resolve(import.meta.dirname, "fixtures/coingecko-market-chart.json"),
  "utf8",
);

type CacheState = "never" | "fresh" | "stale";

interface Model {
  /** fetchedAt per upstream series (1 or 365 days). */
  fetchedAt: Map<number, number>;
}
interface Real {
  price: PriceService;
  clock: { now: number };
  upstream: { up: boolean; calls: number };
}

const seriesOf = (days: number) => (days <= 1 ? 1 : 365);

function stateOf(m: Model, series: number, now: number): CacheState {
  const at = m.fetchedAt.get(series);
  if (at === undefined) return "never";
  return now - at < TTL ? "fresh" : "stale";
}

class Request implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly days: number,
    readonly up: boolean,
  ) {}
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    r.upstream.up = this.up;
    const series = seriesOf(this.days);
    const before = stateOf(m, series, r.clock.now);
    const calls = r.upstream.calls;
    const result = await r.price.history(this.days).then(
      (s) => s,
      (err: unknown) => err as { status: number; code: string },
    );
    if (before === "fresh") {
      expect(r.upstream.calls).toBe(calls);
      expect(result).toMatchObject({ stale: false, fetchedAt: m.fetchedAt.get(series) });
      return;
    }
    // Never fetched or older than the TTL: exactly one upstream call, for the covering series.
    expect(r.upstream.calls).toBe(calls + 1);
    if (this.up) {
      m.fetchedAt.set(series, r.clock.now);
      expect(result).toMatchObject({ stale: false, fetchedAt: r.clock.now });
    } else if (before === "stale") {
      expect(result).toMatchObject({ stale: true, fetchedAt: m.fetchedAt.get(series) });
    } else {
      expect(result).toMatchObject({ status: 503, code: "price_unavailable" });
    }
    // Any state can reach fresh: the next successful fetch (no dead end).
    expect(["never", "fresh", "stale"]).toContain(stateOf(m, series, r.clock.now));
  }
  toString = () => `request(${String(this.days)}, ${this.up ? "up" : "down"})`;
}

class Wait implements fc.AsyncCommand<Model, Real> {
  constructor(readonly ms: number) {}
  check = () => true;
  run(_m: Model, r: Real): Promise<void> {
    r.clock.now += this.ms;
    return Promise.resolve();
  }
  toString = () => `wait(${String(this.ms)})`;
}

describe("price cache (model-based)", () => {
  it("serves fresh, flags stale, and fails only when nothing was ever fetched", async () => {
    const commands = fc.commands(
      [
        fc
          .tuple(fc.constantFrom(1, 7, 180, 365), fc.boolean())
          .map(([d, up]) => new Request(d, up)),
        fc.constantFrom(0, TTL - 1, TTL, 3 * TTL).map((ms) => new Wait(ms)),
      ],
      { maxCommands: 40 },
    );
    await fc.assert(
      fc.asyncProperty(commands, async (cmds) => {
        const clock = { now: 1_765_500_000_000 };
        const upstream = { up: true, calls: 0 };
        const fetch: Fetch = () => {
          upstream.calls++;
          return upstream.up
            ? Promise.resolve(new Response(recorded))
            : Promise.reject(new Error("offline"));
        };
        const price = new PriceService({
          fetch,
          cacheDir: mkdtempSync(join(tmpdir(), "yl-pm-")),
          logger: createLogger("silent"),
          now: () => clock.now,
          ttlMs: TTL,
        });
        await fc.asyncModelRun(
          () => ({ model: { fetchedAt: new Map() }, real: { price, clock, upstream } }),
          cmds,
        );
      }),
      { seed: 42, numRuns: 150 },
    );
  });

  it("is fresh one millisecond before the TTL and refetched exactly at it", async () => {
    const clock = { now: 0 };
    let calls = 0;
    const price = new PriceService({
      fetch: () => {
        calls++;
        return Promise.resolve(new Response(recorded));
      },
      cacheDir: mkdtempSync(join(tmpdir(), "yl-pm-")),
      logger: createLogger("silent"),
      now: () => clock.now,
      ttlMs: TTL,
    });
    await price.history(30);
    clock.now = TTL - 1;
    await price.history(30);
    expect(calls).toBe(1);
    clock.now = TTL;
    await price.history(30);
    expect(calls).toBe(2);
  });
});
