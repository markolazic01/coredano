// Typed client for the backend REST API (docs/v1/INTERFACES.md section 4).
// Every response is parsed, so a shape drift fails loudly here, not in a screen.
import type { z } from "zod";
import {
  configSchema,
  errorSchema,
  faucetClaimSchema,
  faucetStatusSchema,
  type FaucetAsset,
  healthSchema,
  offersSchema,
  poolsSchema,
  portfolioSchema,
  positionDetailSchema,
  positionsSchema,
  priceViewSchema,
  stakeDetailSchema,
  statsSchema,
  txHashSchema,
  txStatusSchema,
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

/** GET /api/offers filters (INTERFACES.md section 4.2). */
export interface OfferQuery {
  ratio?: number;
  termDays?: number;
  end?: "payBack" | "keepLending" | "renewable";
  minAmount?: bigint;
  maxAmount?: bigint;
}

/** The portfolio endpoint takes at most this many addresses. */
export const MAX_PORTFOLIO_ADDRESSES = 20;

function query(params: Record<string, string | number | bigint | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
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
    // null: no price record indexed yet. A normal state (the app treats it like a stale
    // price), so an older backend's 503 price_unavailable is read the same way.
    price: () =>
      request(priceViewSchema.nullable(), "/api/price").catch((e: unknown) => {
        if (e instanceof ApiError && e.code === "price_unavailable")
          return null;
        throw e;
      }),
    offers: (q: OfferQuery = {}) =>
      request(offersSchema, `/api/offers${query({ ...q })}`),
    positions: (q: { state?: string; limit?: number; cursor?: string } = {}) =>
      request(positionsSchema, `/api/positions${query(q)}`),
    position: (id: string) =>
      request(positionDetailSchema, `/api/positions/${encodeURIComponent(id)}`),
    stake: (id: string) =>
      request(
        stakeDetailSchema,
        `/api/positions/${encodeURIComponent(id)}/stake`,
      ),
    portfolio: (addresses: string[]) => {
      const q = new URLSearchParams();
      for (const a of addresses.slice(0, MAX_PORTFOLIO_ADDRESSES))
        q.append("address", a);
      return request(portfolioSchema, `/api/portfolio?${q.toString()}`);
    },
    pools: () => request(poolsSchema, "/api/pools"),
    stats: () => request(statsSchema, "/api/stats"),
    /** Test funds on this network; with an address, when it may claim again. */
    faucetStatus: (address?: string) =>
      request(faucetStatusSchema, `/api/faucet${query({ address })}`),
    /** One claim of a test asset (tUSDC by default, as stage 1 posted it). */
    faucet: (address: string, asset: FaucetAsset = "usdc") =>
      request(faucetClaimSchema, "/api/faucet", post({ address, asset })),
    submit: (cbor: string) =>
      request(txHashSchema, "/api/submit", post({ cbor })),
    /**
     * SUB-3: is the transaction on chain? QA-5: `/api/chain/tx-status` answers 200
     * `{ confirmed }` either way, so polling a pending transaction logs no 404.
     */
    chainTx: async (hash: string): Promise<boolean> =>
      (
        await request(
          txStatusSchema,
          `/api/chain/tx-status/${encodeURIComponent(hash)}`,
        )
      ).confirmed,
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
