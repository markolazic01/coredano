import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import type { Network } from "./config.js";
import { ApiError, errorBody, sendError } from "./http/errors.js";
import type { Logger } from "./logger.js";

export interface Tip {
  slot: number;
  /** POSIX ms. */
  time: number;
}

export interface AppDeps {
  network: Network;
  frontendOrigin: string;
  logger: Logger;
  /** The last block the indexer saw, from SQLite; null before the first sync. */
  tip: () => Tip | null;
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
    const tip = deps.tip();
    return c.json({
      ok: true,
      network: deps.network,
      tip: tip === null ? null : { slot: tip.slot, time: new Date(tip.time).toISOString() },
    });
  });

  app.notFound((c) => c.json(errorBody("not_found", "no such route"), 404));
  app.onError((err, c) => {
    if (err instanceof ApiError) return sendError(c, err);
    deps.logger.error({ err: { name: err.name, message: err.message } }, "unhandled error");
    return c.json(errorBody("internal", "internal error"), 500);
  });

  return app;
}
