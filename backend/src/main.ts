import { mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createApp } from "./app.js";
import { createBlockfrostChain } from "./chain/blockfrost.js";
import { loadConfig } from "./config.js";
import { deploymentSource, loadDeployment } from "./deployment.js";
import { HolderSync } from "./holders.js";
import { Indexer } from "./indexer.js";
import { IndexerStatus } from "./indexer-status.js";
import { FaucetLedger } from "./faucet/ledger.js";
import { FaucetService } from "./faucet/service.js";
import { every } from "./jobs.js";
import { Keeper } from "./keeper.js";
import { createLogger } from "./logger.js";
import { PriceService } from "./market/price.js";
import { refreshStakingYield } from "./market/staking.js";
import { ipKey } from "./http/rate-limit.js";
import { quoteAdaUsd, recordFromUsd } from "./price/sources.js";
import { PriceUpdater, fixedUsdSource } from "./price/updater.js";
import { loadRiskTable } from "./risk.js";
import { indexerForward } from "./routes/chain-proxy.js";
import { loadSdk } from "./sdk.js";
import { StakeSync } from "./stake-sync.js";
import { Store } from "./store.js";
import { sdkPricePublisher, sdkWithdraw, walletFor } from "./wallets.js";

const BACKEND_DIR = resolve(import.meta.dirname, "..");
const REPO_ROOT = resolve(BACKEND_DIR, "..");
// process.env wins; then off-chain/.env (the gitignored deployer key), then the root .env.
for (const file of [join(REPO_ROOT, "off-chain", ".env"), join(REPO_ROOT, ".env")]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const config = loadConfig(process.env);
const logger = createLogger(config.logLevel);
const dataDir = resolve(BACKEND_DIR, config.dataDir);
mkdirSync(dataDir, { recursive: true });

const store = new Store(join(dataDir, `yieldloan-v1-${config.network}.sqlite`));
const deploymentPath = resolve(REPO_ROOT, config.deploymentFile);
// A malformed file at boot is still fatal; later edits are re-read on the fly (IDX-7).
loadDeployment(deploymentPath);
const deployment = deploymentSource(deploymentPath, (err) => {
  logger.error({ err: err.message }, "the deployment file does not parse");
});
const risk = loadRiskTable(join(REPO_ROOT, "docs", "v1", "backtest", "risk.json"));
if (risk.length === 0) logger.warn("docs/v1/backtest/risk.json missing: risk labels are null");
const sdk = await loadSdk(join(REPO_ROOT, "off-chain", "dist"), logger, config);
const chain = config.indexerUrl
  ? createBlockfrostChain({
      baseUrl: config.indexerUrl,
      projectId: config.blockfrostProjectId,
      // Yaci Store (the devnet) has no script-credential query.
      byAddress: config.network === "devnet",
    })
  : null;

/** Stale once no sync has succeeded for this long: ten polls, and at least 30 s. */
const status = new IndexerStatus(() => Date.now(), Math.max(30_000, 10 * config.pollIntervalMs));
const chainNow = () => status.chainNow();

if (chain === null) {
  status.apply({ type: "unavailable", reason: "no_chain" });
  logger.warn("indexer idle: needs INDEXER_URL");
} else if (sdk.decodePosition === null) {
  status.apply({ type: "unavailable", reason: "no_sdk" });
  logger.warn("indexer idle: needs the built SDK (off-chain/dist)");
} else {
  const stakeSync = new StakeSync({ chain, store, deployment, now: () => Date.now() });
  const holders = new HolderSync({ chain, store });
  new Indexer({
    chain,
    store,
    deployment,
    decodePosition: sdk.decodePosition,
    decodeSettings: sdk.decodeSettings,
    logger,
    status,
    // A changed position's tokens and stake account are re-read at once (Take, Repay, Close).
    afterSync: async (changed) => {
      await holders.refresh(changed);
      await stakeSync.refresh(changed);
    },
  }).start(config.pollIntervalMs);
  every("stake-accounts", config.rewardsRefreshMs, () => stakeSync.refreshAll(), logger);
  every("holders", Math.max(10_000, 10 * config.pollIntervalMs), () => holders.refresh(), logger);
  every(
    "pools",
    3_600_000,
    async () => {
      const pools = await chain.pools();
      store.putPools(pools);
      return pools.length > 0 ? "ok" : "empty";
    },
    logger,
  );
  every("staking-yield", config.stakingRefreshMs, () => refreshStakingYield(chain, store), logger);
}

const MINUTE = 60_000;
const price = new PriceService({ fetch, cacheDir: dataDir, logger });
price.warm();
every(
  "ada-price",
  5 * MINUTE,
  async () => {
    await price.history(1);
    return "ok";
  },
  logger,
);

// The protocol price record updater (spec 4.3): devnet on by default, signed by an admin key.
const pu = config.priceUpdater;
const fixedUsd = fixedUsdSource(join(dataDir, "price-fixed-usd"), pu.fixedUsd);
const priceWallet =
  sdk.connect !== null && pu.mnemonic !== null
    ? walletFor(sdk.connect, deployment, pu.mnemonic)
    : null;
if (pu.enabled && priceWallet === null) {
  logger.warn("price updater off: needs the built SDK and PRICE_SIGNER_MNEMONIC");
}
const priceUpdater = new PriceUpdater({
  enabled: pu.enabled,
  publisher: priceWallet === null ? null : sdkPricePublisher(priceWallet),
  state: () => store.price(),
  quote: async (asOf) => {
    const decimals = deployment()?.principal.decimals ?? 6;
    const { usd } = await quoteAdaUsd({ sources: pu.sources, fixedUsd: fixedUsd(), fetch });
    return recordFromUsd(usd, decimals, asOf);
  },
  now: chainNow,
  moveBps: pu.moveBps,
  refreshMs: pu.refreshMs,
  logger,
});
if (pu.enabled && priceWallet !== null) {
  every("price-updater", Math.min(30_000, pu.refreshMs), () => priceUpdater.job(), logger);
}

const kc = config.keeper;
if (kc.enabled) {
  if (sdk.connect === null || kc.mnemonic === null) {
    logger.warn("keeper off: needs the built SDK and KEEPER_MNEMONIC");
  } else {
    const keeper = new Keeper({
      store,
      minLovelace: kc.minLovelace,
      withdraw: sdkWithdraw(walletFor(sdk.connect, deployment, kc.mnemonic)),
      now: () => Date.now(),
      cooldownMs: Math.max(5 * MINUTE, 2 * kc.intervalMs),
      logger,
    });
    every("keeper", kc.intervalMs, () => keeper.job(), logger);
  }
}

// Test funds: the faucet wallet's own key (FAUCET_MNEMONIC), never the deployer's.
const faucet = new FaucetService({
  network: config.network,
  config: config.faucet,
  ledger: new FaucetLedger(join(dataDir, `faucet-${config.network}.sqlite`)),
  deployment,
  open: sdk.openFaucet,
  now: () => Date.now(),
  logger,
});
if (faucet.enabled) {
  every("faucet-balance", 60_000, () => faucet.refreshBalance(), logger);
  void faucet.address().then(
    (address) => {
      logger.info({ address }, "faucet wallet");
    },
    (err: unknown) => {
      logger.warn({ err: (err as Error).message }, "faucet wallet did not open");
    },
  );
}

const app = createApp({
  network: config.network,
  frontendOrigin: config.frontendOrigin,
  logger,
  store,
  deployment,
  now: () => Date.now(),
  chainNow,
  syncing: () => status.syncing(),
  indexer: () => status.report(),
  priceUpdater: () => priceUpdater.status(),
  risk,
  stakingRateEstimatePct: config.stakingRateEstimatePct,
  defaultPool: config.defaultPool,
  price,
  faucet,
  submitTx: chain ? (cbor) => chain.submitTx(cbor) : null,
  chainForward: config.indexerUrl
    ? indexerForward(config.indexerUrl, config.blockfrostProjectId)
    : null,
  clientIp: (c) => ipKey(getConnInfo(c).remote.address ?? "unknown"),
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port, network: config.network }, "backend listening");
});
// A taken port is a clear, fatal startup error, not an unhandled exception (DEMO-1).
server.on("error", (err: NodeJS.ErrnoException) => {
  logger.fatal(
    { port: config.port, code: err.code },
    err.code === "EADDRINUSE" ? "port in use: is another backend running?" : "server error",
  );
  process.exit(1);
});
