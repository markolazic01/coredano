import type { Context, Hono } from "hono";
import { z } from "zod";
import type { FaucetService } from "../faucet/service.js";
import { ApiError } from "../http/errors.js";
import { parseInput } from "../http/validate.js";
import { RateLimited } from "../faucet/service.js";

export interface FaucetRoutesDeps {
  faucet: FaucetService;
  /** The peer address of the request. Proxy headers are not trusted. */
  clientIp: (c: Context) => string;
}

const address = z.string().min(1).max(200);
// `asset` defaults to tUSDC: a stage 1 client posting `{ address }` keeps working.
const claimBody = z.object({ address, asset: z.enum(["usdc", "ada"]).default("usdc") });
const statusQuery = z.object({ address: address.optional() });

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, "bad_request", "body: expected JSON");
  }
}

/** Test funds (INTERFACES.md 4.2): per-network availability, and one claim per asset. */
export function faucetRoutes(app: Hono, deps: FaucetRoutesDeps): void {
  app.get("/api/faucet", (c) => {
    const { address: a } = parseInput(statusQuery, c.req.query());
    return c.json(deps.faucet.status(a ?? null));
  });

  app.post("/api/faucet", async (c) => {
    const { address: a, asset } = parseInput(claimBody, await jsonBody(c));
    try {
      return c.json(await deps.faucet.claim(a, asset, deps.clientIp(c)));
    } catch (err) {
      if (err instanceof RateLimited) {
        c.header("Retry-After", String(err.retryAfterSeconds));
      }
      throw err;
    }
  });
}
