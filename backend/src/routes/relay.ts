import type { Context, Hono } from "hono";
import { z } from "zod";
import { parseAddress } from "../cardano/address.js";
import { ChainError } from "../chain/types.js";
import type { Network } from "../config.js";
import type { Deployment } from "../deployment.js";
import { ApiError } from "../http/errors.js";
import { RateLimiter } from "../http/rate-limit.js";
import { parseInput } from "../http/validate.js";
import type { Logger } from "../logger.js";
import type { Faucet } from "../sdk.js";

export interface RelayRoutesDeps {
  network: Network;
  deployment: Deployment | null;
  logger: Logger;
  now: () => number;
  /** The SDK's faucet, null when the SDK or the deployer key is missing. */
  faucet: Faucet | null;
  /** Relays a signed transaction; null when no chain is configured. */
  submitTx: ((cborHex: string) => Promise<string>) | null;
  /** The peer address of the request. Proxy headers are not trusted. */
  clientIp: (c: Context) => string;
}

const HOUR = 3_600_000;
const FAUCET_USDC_WHOLE = 1000n;
const FAUCET_DEVNET_LOVELACE = 1_000_000_000n;
/** The ledger's max transaction size is 16 KiB, so twice that in hex. */
const MAX_TX_HEX = 32_768;
const MESSAGE_SNIPPET = 300;

const faucetBody = z.object({ address: z.string().min(1).max(200) });
const submitBody = z.object({
  cbor: z
    .string()
    .min(2)
    .max(MAX_TX_HEX)
    .regex(/^([0-9a-fA-F]{2})+$/, "expected hex"),
});

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, "bad_request", "body: expected JSON");
  }
}

export function relayRoutes(app: Hono, deps: RelayRoutesDeps): void {
  const faucetPerIp = new RateLimiter(10, HOUR, deps.now);
  const faucetPerAddress = new RateLimiter(2, HOUR, deps.now);
  const submitPerIp = new RateLimiter(30, 60_000, deps.now);
  // One deployer wallet: concurrent builds would pick the same UTxOs and one would be
  // rejected. The SDK faucet waits for confirmation, so the next build sees fresh UTxOs.
  let faucetQueue: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(task: () => Promise<T>): Promise<T> => {
    const run = faucetQueue.then(task, task);
    faucetQueue = run.catch(() => undefined);
    return run;
  };

  app.post("/api/faucet", async (c) => {
    const { address } = parseInput(faucetBody, await jsonBody(c));
    const parsed = parseAddress(address);
    if (!parsed?.payment || !parsed.testnet) {
      throw new ApiError(400, "bad_request", "address: not a test-network payment address");
    }
    if (deps.deployment === null) {
      throw new ApiError(503, "not_deployed", "no deployment file for this network yet");
    }
    if (deps.faucet === null)
      throw new ApiError(503, "faucet_unavailable", "faucet not configured");

    const ip = deps.clientIp(c);
    if (!faucetPerIp.allows(ip) || !faucetPerAddress.allows(address)) {
      throw new ApiError(429, "rate_limited", "faucet limit reached, try again later");
    }
    faucetPerIp.take(ip);
    faucetPerAddress.take(address);

    const usdc = FAUCET_USDC_WHOLE * 10n ** BigInt(deps.deployment.principal.decimals);
    const amounts =
      deps.network === "devnet" ? { usdc, lovelace: FAUCET_DEVNET_LOVELACE } : { usdc };
    try {
      const { faucet, deployment } = deps;
      const txHash = await oneAtATime(() => faucet(deployment, address, amounts));
      deps.logger.info({ txHash }, "faucet sent");
      return c.json({ txHash });
    } catch (err) {
      deps.logger.warn({ err: (err as Error).message }, "faucet failed");
      faucetPerIp.refund(ip);
      faucetPerAddress.refund(address);
      throw new ApiError(502, "faucet_failed", "the faucet transaction failed");
    }
  });

  app.post("/api/submit", async (c) => {
    if (!submitPerIp.take(deps.clientIp(c))) {
      throw new ApiError(429, "rate_limited", "too many submissions, slow down");
    }
    const { cbor } = parseInput(submitBody, await jsonBody(c));
    if (deps.submitTx === null) throw new ApiError(503, "chain_unavailable", "no chain configured");
    try {
      return c.json({ txHash: await deps.submitTx(cbor.toLowerCase()) });
    } catch (err) {
      const message = (err as Error).message.slice(0, MESSAGE_SNIPPET);
      if (err instanceof ChainError && err.status >= 400 && err.status < 500) {
        throw new ApiError(400, "submit_rejected", message);
      }
      deps.logger.warn({ err: message }, "submit failed");
      throw new ApiError(502, "submit_failed", "the chain could not be reached");
    }
  });
}
