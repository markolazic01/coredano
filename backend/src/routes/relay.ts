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
  deployment: () => Deployment | null;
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

const NETWORK_ERROR =
  /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network/i;
const LEDGER_ERROR =
  /ApplyTxError|LedgerPredFailure|TxValidationError|BadInputsUTxO|ValueNotConserved|OutsideValidity|ScriptFailure|ExUnits|FeeTooSmall/;

const isTimeout = (err: unknown) => err instanceof Error && err.name === "TimeoutError";

/** Why a faucet transaction failed, as the documented error (FAU-1); the quota is refunded. */
export function faucetError(err: unknown): ApiError {
  const message = err instanceof Error ? err.message : String(err);
  if (/no mnemonic/i.test(message)) {
    return new ApiError(503, "faucet_unavailable", "faucet not configured");
  }
  if (/insufficient|not enough|no UTxOs|did not fund/i.test(message)) {
    return new ApiError(503, "faucet_empty", "the faucet has run out of funds");
  }
  if (/was not confirmed/i.test(message)) {
    return new ApiError(
      504,
      "faucet_timeout",
      "the faucet transaction was sent but not confirmed in time; check your balance before retrying",
    );
  }
  if (err instanceof ChainError || isTimeout(err) || NETWORK_ERROR.test(message)) {
    return new ApiError(503, "chain_unavailable", "the chain could not be reached");
  }
  return new ApiError(502, "faucet_failed", "the faucet transaction failed");
}

/**
 * How an upstream submit failure is reported (SUB-1). Only a ledger rejection is submit_rejected;
 * a busy or misconfigured provider is chain_busy or chain_unavailable; anything else may still
 * have reached the chain, so it is submit_failed: check the transaction before signing again.
 */
export function submitError(err: unknown): ApiError {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, MESSAGE_SNIPPET);
  if (err instanceof ChainError) {
    if (err.status === 429) return new ApiError(503, "chain_busy", "the chain provider is busy");
    if ([401, 402, 403, 404].includes(err.status)) {
      return new ApiError(503, "chain_unavailable", "the chain provider refused the request");
    }
    if (err.status >= 400 && err.status < 500) return new ApiError(400, "submit_rejected", message);
    if (LEDGER_ERROR.test(err.message)) return new ApiError(400, "submit_rejected", message);
  }
  return new ApiError(
    502,
    "submit_failed",
    isTimeout(err)
      ? "the chain did not answer in time; the transaction may still land"
      : "the chain could not be reached; the transaction may still land",
  );
}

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
    const deployment = deps.deployment();
    if (deployment === null) {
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

    const usdc = FAUCET_USDC_WHOLE * 10n ** BigInt(deployment.principal.decimals);
    const amounts =
      deps.network === "devnet" ? { usdc, lovelace: FAUCET_DEVNET_LOVELACE } : { usdc };
    try {
      const { faucet } = deps;
      const txHash = await oneAtATime(() => faucet(deployment, address, amounts));
      deps.logger.info({ txHash }, "faucet sent");
      return c.json({ txHash });
    } catch (err) {
      deps.logger.warn({ err: (err as Error).message }, "faucet failed");
      faucetPerIp.refund(ip);
      faucetPerAddress.refund(address);
      throw faucetError(err);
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
      const apiError = submitError(err);
      if (apiError.status !== 400) {
        deps.logger.warn(
          { err: (err as Error).message.slice(0, MESSAGE_SNIPPET) },
          "submit failed",
        );
      }
      throw apiError;
    }
  });
}
