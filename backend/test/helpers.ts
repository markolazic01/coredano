import { resolve } from "node:path";
import { createApp, type AppDeps } from "../src/app.js";
import { createLogger } from "../src/logger.js";
import { PriceService } from "../src/market/price.js";
import { loadRiskTable } from "../src/risk.js";
import { FaucetLedger } from "../src/faucet/ledger.js";
import { FaucetService, type FaucetSender, type FaucetServiceDeps } from "../src/faucet/service.js";
import { Store } from "../src/store.js";
import { deployment } from "./fakes.js";

export const NOW = Date.UTC(2026, 11, 12);
/** The real risk table, read from docs/v1/backtest/risk.json as the server reads it. */
export const RISK = loadRiskTable(
  resolve(import.meta.dirname, "..", "..", "docs", "v1", "backtest", "risk.json"),
);

/** A faucet wallet that "sends" at once; `send` records or fails as a test needs. */
export function fakeSender(
  send: FaucetSender["send"] = () => Promise.resolve("f".repeat(64)),
  balance = { lovelace: 10n ** 13n, usdc: 10n ** 13n },
): FaucetSender {
  return { address: "addr_test1faucet", balance: () => Promise.resolve(balance), send };
}

/** The faucet service on the devnet defaults (500 tUSDC, 1,000 tADA, one claim a minute). */
export function makeFaucet(
  overrides: Partial<FaucetServiceDeps> & { sender?: FaucetSender } = {},
): FaucetService {
  const { sender = fakeSender(), ...rest } = overrides;
  return new FaucetService({
    network: "devnet",
    config: {
      usdcWhole: 500n,
      adaLovelace: 1_000_000_000n,
      cooldownMs: 60_000,
      claimsPerIp: 1,
      keyed: true,
    },
    ledger: new FaucetLedger(),
    deployment: () => deployment,
    open: () => Promise.resolve(sender),
    now: () => NOW,
    logger: createLogger("silent"),
    ...rest,
  });
}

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
      lastSyncAt: NOW,
      lagMs: 0,
      lastError: null,
      skipped: 0,
      undecodable: 0,
      resets: 0,
    }),
    priceUpdater: () => ({ state: "ok", lastRunAt: NOW, lastError: null }),
    risk: RISK,
    stakingRateEstimatePct: 2.1,
    price: new PriceService({
      fetch: () => Promise.reject(new Error("offline")),
      cacheDir: "/nonexistent/yieldloan-test",
      logger: createLogger("silent"),
    }),
    faucet: makeFaucet({ network: overrides.network ?? "devnet" }),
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
