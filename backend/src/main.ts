import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createApp } from "./app.js";
import { createBlockfrostChain } from "./chain/blockfrost.js";
import { loadConfig } from "./config.js";
import { loadDeployment } from "./deployment.js";
import { Indexer } from "./indexer.js";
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
const deployment = loadDeployment(join(REPO_ROOT, "deployments", `${config.network}.json`));
const sdk = await loadSdk(join(REPO_ROOT, "off-chain", "dist"), logger);
const chain = config.indexerUrl
  ? createBlockfrostChain({
      baseUrl: config.indexerUrl,
      projectId: config.blockfrostProjectId,
      // Yaci Store (the devnet) has no script-credential query.
      byAddress: config.network === "devnet",
    })
  : null;

if (chain && deployment && sdk.decodePosition) {
  new Indexer({ chain, store, deployment, decodePosition: sdk.decodePosition, logger }).start(
    config.pollIntervalMs,
  );
} else {
  logger.warn(
    { chain: chain !== null, deployment: deployment !== null, sdk: sdk.decodePosition !== null },
    "indexer idle: needs INDEXER_URL, a deployment file and the built SDK",
  );
}

const MINUTE = 60_000;
const price = new PriceService({ fetch, cacheDir: dataDir, logger });
price.warm([1, 180]);
every("ada-price", 5 * MINUTE, () => price.history(1), logger);
if (chain) {
  every("staking-yield", 60 * MINUTE, () => refreshStakingYield(chain, store), logger);
  every(
    "lender-rewards",
    config.rewardsRefreshMs,
    () => refreshLenderRewards(chain, store),
    logger,
  );
}

const app = createApp({
  network: config.network,
  frontendOrigin: config.frontendOrigin,
  logger,
  store,
  deployment,
  now: () => Date.now(),
  price,
  adaUsd: () => price.latest(),
  stakingApyPct: () => latestApyPct(store),
  faucet: sdk.faucet,
  submitTx: chain ? (cbor) => chain.submitTx(cbor) : null,
  chainForward: config.indexerUrl
    ? indexerForward(config.indexerUrl, config.blockfrostProjectId)
    : null,
  clientIp: (c) => ipKey(getConnInfo(c).remote.address ?? "unknown"),
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port, network: config.network }, "backend listening");
});
