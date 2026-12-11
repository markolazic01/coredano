import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

const ROOT_ENV = resolve(import.meta.dirname, "../../.env");
if (existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);

const config = loadConfig(process.env);
const logger = createLogger(config.logLevel);

const app = createApp({
  network: config.network,
  frontendOrigin: config.frontendOrigin,
  logger,
  tip: () => null,
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port, network: config.network }, "backend listening");
});
