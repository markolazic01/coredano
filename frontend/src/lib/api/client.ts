// Typed client for the backend REST API (docs/stage1/INTERFACES.md section 4).
// Every response is parsed, so a shape drift fails loudly here, not in a screen.
import type { z } from "zod";
import {
  adaPriceSchema,
  configSchema,
  errorSchema,
  healthSchema,
  loansSchema,
  offersSchema,
  positionSchema,
  rewardsSchema,
  stakingYieldSchema,
  statsSchema,
  txHashSchema,
} from "./schemas";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface OfferQuery {
  minLoanSize?: number;
  /** term in milliseconds */
  term?: number;
  /** A lender's address: their own open offers, expired ones included. */
  lender?: string;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** DATA-1: a backend that accepts the connection but never answers must not hang a screen. */
export const REQUEST_TIMEOUT_MS = 15_000;

export function createApiClient(
  baseUrl: string,
  fetchFn: FetchFn = (i, o) => fetch(i, o),
  timeoutMs = REQUEST_TIMEOUT_MS,
) {
  async function send(path: string, init?: RequestInit): Promise<Response> {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      abort.abort();
    }, timeoutMs);
    try {
      return await fetchFn(`${baseUrl}${path}`, {
        ...init,
        signal: abort.signal,
      });
    } catch (e) {
      if (abort.signal.aborted)
        throw new ApiError(0, "timeout", `No answer from ${path}`);
      throw new ApiError(
        0,
        "network",
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function request<S extends z.ZodType>(
    schema: S,
    path: string,
    init?: RequestInit,
  ): Promise<z.output<S>> {
    const res = await send(path, init);
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const err = errorSchema.safeParse(body);
      throw err.success
        ? new ApiError(res.status, err.data.error.code, err.data.error.message)
        : new ApiError(res.status, "http", `HTTP ${String(res.status)}`);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        res.status,
        "bad-response",
        `Unexpected response from ${path}`,
      );
    }
    return parsed.data;
  }

  const post = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    health: () => request(healthSchema, "/api/health"),
    config: () => request(configSchema, "/api/config"),
    offers: (q: OfferQuery = {}) => {
      const params = new URLSearchParams();
      if (q.minLoanSize !== undefined)
        params.set("minLoanSize", String(q.minLoanSize));
      if (q.term !== undefined) params.set("term", String(q.term));
      if (q.lender !== undefined) params.set("lender", q.lender);
      const qs = params.toString();
      return request(offersSchema, `/api/offers${qs ? `?${qs}` : ""}`);
    },
    loans: (address: string) =>
      request(loansSchema, `/api/loans?address=${encodeURIComponent(address)}`),
    position: (name: string) =>
      request(positionSchema, `/api/positions/${encodeURIComponent(name)}`),
    stats: () => request(statsSchema, "/api/stats"),
    adaPrice: (days = 180) =>
      request(adaPriceSchema, `/api/market/ada-price?days=${String(days)}`),
    stakingYield: (epochs = 10) =>
      request(
        stakingYieldSchema,
        `/api/market/staking-yield?epochs=${String(epochs)}`,
      ),
    rewards: (stake: string) =>
      request(rewardsSchema, `/api/rewards?stake=${encodeURIComponent(stake)}`),
    faucet: (address: string) =>
      request(txHashSchema, "/api/faucet", post({ address })),
    submit: (cbor: string) =>
      request(txHashSchema, "/api/submit", post({ cbor })),
    /** SUB-3: is the transaction on chain? Through the keyless chain proxy; 404 means not (yet). */
    chainTx: async (hash: string): Promise<boolean> => {
      const res = await send(`/api/chain/txs/${encodeURIComponent(hash)}`);
      if (res.status === 404) return false;
      if (!res.ok)
        throw new ApiError(res.status, "http", `HTTP ${String(res.status)}`);
      return true;
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
