import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import type { Network } from "./config.js";
import type { IndexerReport } from "./indexer-status.js";
import type { UpdaterStatus } from "./price/updater.js";
import { ApiError, errorBody, sendError } from "./http/errors.js";
import type { Logger } from "./logger.js";
import { chainProxyRoutes, type ChainProxyDeps } from "./routes/chain-proxy.js";
import { faucetRoutes, type FaucetRoutesDeps } from "./routes/faucet.js";
import { marketRoutes, type MarketRoutesDeps } from "./routes/market.js";
import { positionRoutes, type PositionRoutesDeps } from "./routes/positions.js";
import { relayRoutes, type RelayRoutesDeps } from "./routes/relay.js";

export interface AppDeps
  extends PositionRoutesDeps, MarketRoutesDeps, RelayRoutesDeps, FaucetRoutesDeps, ChainProxyDeps {
  network: Network;
  frontendOrigin: string;
  logger: Logger;
  indexer: () => IndexerReport;
  priceUpdater: () => UpdaterStatus;
}

const MAX_BODY_BYTES = 64 * 1024;

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.use("*", secureHeaders());
  app.use("/api/*", cors({ origin: deps.frontendOrigin, allowMethods: ["GET", "POST"] }));
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json(errorBody("payload_too_large", "request body too large"), 413),
    }),
  );

  app.get("/api/health", (c) => {
    const tip = deps.store.tip();
    const indexer = deps.indexer();
    // ok means the lists are current: "no offers" then really means none (API-1).
    return c.json({
      ok: indexer.state === "synced",
      network: deps.network,
      tip: tip === null ? null : { slot: tip.slot, time: tip.time },
      indexer,
      priceUpdater: deps.priceUpdater(),
    });
  });
  positionRoutes(app, deps);
  marketRoutes(app, deps);
  relayRoutes(app, deps);
  faucetRoutes(app, deps);
  chainProxyRoutes(app, deps);

  app.notFound((c) => c.json(errorBody("not_found", "no such route"), 404));
  app.onError((err, c) => {
    if (err instanceof ApiError) return sendError(c, err);
    deps.logger.error({ err: { name: err.name, message: err.message } }, "unhandled error");
    return c.json(errorBody("internal", "internal error"), 500);
  });

  return app;
}
