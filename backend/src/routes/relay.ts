import type { Context, Hono } from "hono";
import { z } from "zod";
import { ChainError } from "../chain/types.js";
import { ApiError } from "../http/errors.js";
import { RateLimiter } from "../http/rate-limit.js";
import { parseInput } from "../http/validate.js";
import type { Logger } from "../logger.js";

export interface RelayRoutesDeps {
  logger: Logger;
  now: () => number;
  /** Relays a signed transaction; null when no chain is configured. */
  submitTx: ((cborHex: string) => Promise<string>) | null;
  /** The peer address of the request. Proxy headers are not trusted. */
  clientIp: (c: Context) => string;
}

/** The ledger's max transaction size is 16 KiB, so twice that in hex. */
const MAX_TX_HEX = 32_768;
const MESSAGE_SNIPPET = 300;

const submitBody = z.object({
  cbor: z
    .string()
    .min(2)
    .max(MAX_TX_HEX)
    .regex(/^([0-9a-fA-F]{2})+$/, "expected hex"),
});

const LEDGER_ERROR =
  /ApplyTxError|LedgerPredFailure|TxValidationError|BadInputsUTxO|ValueNotConserved|OutsideValidity|ScriptFailure|ExUnits|FeeTooSmall/;

const isTimeout = (err: unknown) => err instanceof Error && err.name === "TimeoutError";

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
  const submitPerIp = new RateLimiter(30, 60_000, deps.now);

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
