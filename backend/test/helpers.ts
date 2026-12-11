import { createApp, type AppDeps } from "../src/app.js";
import { createLogger } from "../src/logger.js";
import { PriceService } from "../src/market/price.js";
import { Store } from "../src/store.js";
import { deployment } from "./fakes.js";

export const NOW = Date.UTC(2026, 11, 12);

export function makeApp(overrides: Partial<AppDeps> = {}) {
  const store = overrides.store ?? new Store();
  const deps: AppDeps = {
    network: "devnet",
    frontendOrigin: "http://localhost:5173",
    logger: createLogger("silent"),
    store,
    deployment: () => deployment,
    now: () => NOW,
    chainNow: () => NOW,
    syncing: () => false,
    indexer: () => ({
      state: "synced",
      reason: null,
      lastSyncAt: new Date(NOW).toISOString(),
      lagMs: 0,
      lastError: null,
      skipped: 0,
      undecodable: 0,
      resets: 0,
    }),
    adaUsd: () => ({ usd: 0.5, at: NOW }),
    stakingApyPct: () => 2.5,
    paused: () => false,
    price: new PriceService({
      fetch: () => Promise.reject(new Error("offline")),
      cacheDir: "/nonexistent/yieldloan-test",
      logger: createLogger("silent"),
    }),
    faucet: () => Promise.resolve("f".repeat(64)),
    submitTx: () => Promise.resolve("e".repeat(64)),
    chainForward: null,
    clientIp: (c) => c.req.header("x-test-ip") ?? "127.0.0.1",
    ...overrides,
  };
  return { app: createApp(deps), store };
}

export async function getJson(app: ReturnType<typeof createApp>, path: string, init?: RequestInit) {
  const res = await app.request(path, init);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
