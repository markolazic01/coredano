import { mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createApp } from "./app.js";
import { createBlockfrostChain } from "./chain/blockfrost.js";
import { loadConfig } from "./config.js";
import { deploymentSource, loadDeployment } from "./deployment.js";
import { Indexer } from "./indexer.js";
import { IndexerStatus } from "./indexer-status.js";
import { SettingsWatch } from "./settings-watch.js";
import { every } from "./jobs.js";
import { createLogger } from "./logger.js";
import { PriceService } from "./market/price.js";
import { latestApyPct, refreshLenderRewards, refreshStakingYield } from "./market/staking.js";
import { ipKey } from "./http/rate-limit.js";
import { indexerForward } from "./routes/chain-proxy.js";
import { loadSdk } from "./sdk.js";
import { Store } from "./store.js";

const BACKEND_DIR = resolve(import.meta.dirname, "..");
const REPO_ROOT = resolve(BACKEND_DIR, "..");
const ROOT_ENV = join(REPO_ROOT, ".env");
if (existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);

const config = loadConfig(process.env);
const logger = createLogger(config.logLevel);
const dataDir = resolve(BACKEND_DIR, config.dataDir);
mkdirSync(dataDir, { recursive: true });

const store = new Store(join(dataDir, `yieldloan-${config.network}.sqlite`));
const deploymentPath = join(REPO_ROOT, "deployments", `${config.network}.json`);
// A malformed file at boot is still fatal; later edits are re-read on the fly (IDX-7).
loadDeployment(deploymentPath);
const deployment = deploymentSource(deploymentPath, (err) => {
  logger.error({ err: err.message }, "the deployment file does not parse");
});
const sdk = await loadSdk(join(REPO_ROOT, "off-chain", "dist"), logger);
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
if (chain === null) {
  status.apply({ type: "unavailable", reason: "no_chain" });
  logger.warn("indexer idle: needs INDEXER_URL");
} else if (sdk.decodePosition === null) {
  status.apply({ type: "unavailable", reason: "no_sdk" });
  logger.warn("indexer idle: needs the built SDK (off-chain/dist)");
} else {
  new Indexer({
    chain,
    store,
    deployment,
    decodePosition: sdk.decodePosition,
    logger,
    status,
  }).start(config.pollIntervalMs);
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
if (chain) {
  every("staking-yield", config.stakingRefreshMs, () => refreshStakingYield(chain, store), logger);
  every(
    "lender-rewards",
    config.rewardsRefreshMs,
    () => refreshLenderRewards(chain, store),
    logger,
  );
}

// LC-15: the pause flag comes from the live Settings datum, not the deployment file.
const settings =
  chain && sdk.decodeSettings ? new SettingsWatch(chain, deployment, sdk.decodeSettings) : null;
if (settings) every("settings", config.pollIntervalMs * 10, () => settings.refresh(), logger);

const app = createApp({
  network: config.network,
  frontendOrigin: config.frontendOrigin,
  logger,
  store,
  deployment,
  now: () => Date.now(),
  chainNow: () => status.chainNow(),
  syncing: () => status.syncing(),
  indexer: () => status.report(),
  price,
  adaUsd: () => price.latest(),
  stakingApyPct: () => latestApyPct(store),
  paused: () => settings?.paused() ?? null,
  faucet: sdk.faucet,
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
