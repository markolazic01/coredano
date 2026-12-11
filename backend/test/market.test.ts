import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { stakeAddress } from "../src/cardano/address.js";
import type { Fetch } from "../src/chain/blockfrost.js";
import { createLogger } from "../src/logger.js";
import { PriceService } from "../src/market/price.js";
import {
  latestApyPct,
  refreshLenderRewards,
  refreshStakingYield,
  stakingYieldPoints,
} from "../src/market/staking.js";
import { Store } from "../src/store.js";
import { FakeChain, LENDER, h, offer } from "./fakes.js";
import { getJson, makeApp } from "./helpers.js";
import { errorSchema } from "./contract.js";

const recorded = readFileSync(
  resolve(import.meta.dirname, "fixtures/coingecko-market-chart.json"),
  "utf8",
);
const logger = createLogger("silent");

function counting(respond: () => Response) {
  const calls: string[] = [];
  const fetch: Fetch = (url) => {
    calls.push(url);
    return Promise.resolve(respond());
  };
  return { fetch, calls };
}

const ok = () => new Response(recorded, { headers: { "content-type": "application/json" } });
const offline: Fetch = () => Promise.reject(new Error("offline"));

let dir: string;
let clock: number;
const service = (fetch: Fetch) =>
  new PriceService({ fetch, cacheDir: dir, logger, now: () => clock });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "yl-price-"));
  clock = 1_765_500_000_000;
});

describe("PriceService", () => {
  it("fetches the CoinGecko market chart and serves the cache for five minutes", async () => {
    const { fetch, calls } = counting(ok);
    const price = service(fetch);
    expect(await price.history(180)).toEqual({
      points: [
        { t: 1765324800000, usd: 0.8812 },
        { t: 1765411200000, usd: 0.8954 },
        { t: 1765497600000, usd: 0.9021 },
      ],
      fetchedAt: clock,
      stale: false,
    });
    // Any window longer than a day is cut from the one-year series (PRICE-2).
    expect(calls[0]).toBe(
      "https://api.coingecko.com/api/v3/coins/cardano/market_chart?vs_currency=usd&days=365",
    );
    clock += 4 * 60_000;
    await price.history(180);
    expect(calls).toHaveLength(1);
    clock += 2 * 60_000;
    await price.history(180);
    expect(calls).toHaveLength(2);
    expect(price.latest()).toEqual({ usd: 0.9021, at: clock });
  });

  it("does not hang on a silent CoinGecko: it answers 503 after the timeout", async () => {
    const silent: Fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("timed out", "TimeoutError"));
        });
      });
    const price = new PriceService({ fetch: silent, cacheDir: dir, logger, timeoutMs: 20 });
    await expect(price.history(180)).rejects.toMatchObject({ status: 503 });
  });

  it("shares one request between concurrent callers", async () => {
    const { fetch, calls } = counting(ok);
    const price = service(fetch);
    await Promise.all([price.history(7), price.history(7)]);
    expect(calls).toHaveLength(1);
  });

  it("survives without internet from the copy saved on disk", async () => {
    const fetchedAt = clock;
    await service(counting(ok).fetch).history(180);
    const later = service(offline);
    expect(later.latest()).toBeNull();
    later.warm();
    expect(later.latest()).toEqual({ usd: 0.9021, at: fetchedAt });
    clock += 60 * 60_000;
    // Served, but flagged: the copy is an hour old (PRICE-1).
    expect(await later.history(180)).toMatchObject({ fetchedAt, stale: true });
    expect((await later.history(180)).points).toHaveLength(3);
  });

  it("answers 503 when offline with nothing cached", async () => {
    await expect(service(offline).history(30)).rejects.toMatchObject({
      status: 503,
      code: "price_unavailable",
    });
  });

  it("rejects an error status or an unexpected body", async () => {
    const down = counting(() => new Response("rate limited", { status: 429 }));
    await expect(service(down.fetch).history(30)).rejects.toMatchObject({ status: 503 });
    const odd = counting(() => Response.json({ prices: [] }));
    await expect(service(odd.fetch).history(30)).rejects.toMatchObject({ status: 503 });
  });

  it("ignores a corrupt cache file", async () => {
    writeFileSync(join(dir, "ada-price-30d.json"), "{not json");
    await expect(service(offline).history(30)).rejects.toMatchObject({ status: 503 });
  });

  it("still serves prices when the cache directory is not writable", async () => {
    const price = new PriceService({
      fetch: counting(ok).fetch,
      cacheDir: "/dev/null/nope",
      logger,
    });
    expect((await price.history(1)).points).toHaveLength(2);
  });
});

describe("GET /api/market/ada-price", () => {
  it("returns ISO-time points", async () => {
    const { app } = makeApp({ price: service(counting(ok).fetch) });
    const { status, body } = await getJson(app, "/api/market/ada-price?days=180");
    expect(status).toBe(200);
    expect(body).toEqual({
      points: [
        { t: "2025-12-10T00:00:00.000Z", usd: 0.8812 },
        { t: "2025-12-11T00:00:00.000Z", usd: 0.8954 },
        { t: "2025-12-12T00:00:00.000Z", usd: 0.9021 },
      ],
      fetchedAt: new Date(clock).toISOString(),
      stale: false,
    });
    // One day back from the newest point: the last two days' points, from the same series.
    const day = await getJson(app, "/api/market/ada-price?days=1");
    expect(day.status).toBe(200);
  });

  it.each(["days=0", "days=366", "days=x"])("rejects ?%s", async (q) => {
    const { status, body } = await getJson(makeApp().app, `/api/market/ada-price?${q}`);
    expect(status).toBe(400);
    errorSchema.parse(body);
  });

  it("answers 503 in the documented shape when no price is available", async () => {
    const { status, body } = await getJson(makeApp().app, "/api/market/ada-price");
    expect(status).toBe(503);
    expect(errorSchema.parse(body).error.code).toBe("price_unavailable");
  });
});

describe("staking yield", () => {
  it("is total rewards / active stake × 73 per epoch, from the stored epochs", async () => {
    const chain = new FakeChain();
    chain.epochs = [
      { epoch: 7, rewards: 0n, activeStake: 0n },
      { epoch: 8, rewards: 400_000_000n, activeStake: 1_000_000_000_000n },
      { epoch: 9, rewards: 1_600_000_000n, activeStake: 4_000_000_000_000n },
    ];
    const store = new Store();
    expect(latestApyPct(store)).toBeNull();
    await refreshStakingYield(chain, store);
    expect(stakingYieldPoints(store, 10)).toEqual([
      { epoch: 8, apyPct: 2.92 },
      { epoch: 9, apyPct: 2.92 },
    ]);
    expect(latestApyPct(store)).toBe(2.92);

    const { body } = await getJson(makeApp({ store }).app, "/api/market/staking-yield?epochs=1");
    expect(body).toEqual({ points: [{ epoch: 9, apyPct: 2.92 }] });
  });

  it.each(["epochs=0", "epochs=31"])("rejects ?%s", async (q) => {
    expect((await getJson(makeApp().app, `/api/market/staking-yield?${q}`)).status).toBe(400);
  });
});

describe("rewards per stake credential", () => {
  const stakeHash = h("12", 28);
  let store: Store;

  beforeEach(async () => {
    const chain = new FakeChain();
    chain.rewards.set(stakeAddress({ type: "key", hash: stakeHash }), [
      { epoch: 8, lovelace: 1_200_000n },
      { epoch: 9, lovelace: 2_000_000n },
    ]);
    store = new Store();
    store.upsertLive(offer(h("01", 32), { txHash: h("01", 32), outputIndex: 0 }));
    await refreshLenderRewards(chain, store);
  });

  const expected = {
    totalLovelace: "3200000",
    perEpoch: [
      { epoch: 8, lovelace: "1200000" },
      { epoch: 9, lovelace: "2000000" },
    ],
  };

  it.each([
    ["a reward address", stakeAddress({ type: "key", hash: stakeHash })],
    ["a base address", LENDER],
    ["a credential hash", stakeHash],
  ])("answers for %s", async (_label, stake) => {
    const { status, body } = await getJson(makeApp({ store }).app, `/api/rewards?stake=${stake}`);
    expect(status).toBe(200);
    expect(body).toEqual(expected);
  });

  it("returns zero for a credential it does not track", async () => {
    const { body } = await getJson(makeApp({ store }).app, `/api/rewards?stake=${h("77", 28)}`);
    expect(body).toEqual({ totalLovelace: "0", perEpoch: [] });
  });

  it.each(["", "?stake=", "?stake=addr_test1nope", "?stake=abc"])("rejects %s", async (q) => {
    const { status, body } = await getJson(makeApp({ store }).app, `/api/rewards${q}`);
    expect(status).toBe(400);
    z.object({ error: z.object({ code: z.literal("bad_request") }) }).parse(body);
  });
});
