import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createBlockfrostChain } from "./chain/blockfrost.js";
import { loadConfig } from "./config.js";
import { loadDeployment } from "./deployment.js";
import { Indexer } from "./indexer.js";
import { createLogger } from "./logger.js";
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
  ? createBlockfrostChain({ baseUrl: config.indexerUrl, projectId: config.blockfrostProjectId })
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

const app = createApp({
  network: config.network,
  frontendOrigin: config.frontendOrigin,
  logger,
  store,
  deployment,
  now: () => Date.now(),
  adaUsd: () => null,
  stakingApyPct: () => null,
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port, network: config.network }, "backend listening");
});
