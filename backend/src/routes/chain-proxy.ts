import type { Context, Hono } from "hono";
import { ApiError } from "../http/errors.js";
import { RateLimiter } from "../http/rate-limit.js";

/**
 * Forwards one request to the Blockfrost-compatible indexer, adding the project id server-side.
 * The browser builds transactions with the SDK, which needs fresh chain reads; this keeps the
 * provider key out of the bundle (QUALITY.md, Security rules: Frontend).
 */
export type ChainForward = (
  path: string,
  init: { method: "GET" | "POST"; body?: ArrayBuffer; contentType?: string },
) => Promise<Response>;

export interface ChainProxyDeps {
  /** Null when no indexer is configured. */
  chainForward: ChainForward | null;
  now: () => number;
  clientIp: (c: Context) => string;
}

const hex = (bytes: number) => `[0-9a-f]{${String(bytes * 2)}}`;
const bech32 = "[a-z0-9_]{1,120}";
const unit = "[0-9a-f]{56,120}";

/** Only the reads (and the script evaluation) the SDK's transaction builder makes. */
const ALLOWED: { method: "GET" | "POST"; path: RegExp }[] = [
  { method: "GET", path: /^\/genesis$/ },
  { method: "GET", path: /^\/epochs\/latest(\/parameters)?$/ },
  { method: "GET", path: /^\/blocks\/latest$/ },
  { method: "GET", path: new RegExp(`^/txs/${hex(32)}(/utxos)?$`) },
  { method: "GET", path: new RegExp(`^/addresses/${bech32}/utxos(/${unit})?$`) },
  // v1: a position's stake account and its rewards (INTERFACES.md 4.2).
  { method: "GET", path: new RegExp(`^/accounts/${bech32}(/rewards)?$`) },
  // Mesh resolves a reference script this way when the output has no inline script_ref (Blockfrost).
  { method: "GET", path: new RegExp(`^/scripts/${hex(28)}(/cbor|/json)?$`) },
  { method: "POST", path: /^\/utils\/txs\/evaluate(\/utxos)?$/ },
];
const QUERY = /^(\?[a-z_]+=[0-9a-z_]{1,20}(&[a-z_]+=[0-9a-z_]{1,20})*)?$/;
const PREFIX = "/api/chain";
const MAX_BODY_BYTES = 32_768;

export function chainProxyRoutes(app: Hono, deps: ChainProxyDeps): void {
  const perIp = new RateLimiter(600, 60_000, deps.now);

  /**
   * QA-5: is a transaction on chain? `{ confirmed }` with 200 either way, so polling a pending
   * transaction does not log a 404 in the browser on every try (the proxied `/txs/<hash>` keeps
   * Blockfrost's 404 for the SDK).
   */
  app.get(`${PREFIX}/tx-status/:hash`, async (c) => {
    const hash = c.req.param("hash");
    if (!new RegExp(`^${hex(32)}$`).test(hash)) {
      throw new ApiError(400, "bad_request", "a transaction hash is 64 hex characters");
    }
    if (deps.chainForward === null) {
      throw new ApiError(503, "chain_unavailable", "no chain configured");
    }
    if (!perIp.take(deps.clientIp(c))) {
      throw new ApiError(429, "rate_limited", "too many chain reads, slow down");
    }
    const res = await deps.chainForward(`/txs/${hash}`, { method: "GET" }).catch(() => {
      throw new ApiError(503, "chain_unavailable", "the chain indexer is not reachable");
    });
    if (res.status === 404) return c.json({ confirmed: false });
    if (!res.ok)
      throw new ApiError(502, "chain_error", `the indexer answered ${String(res.status)}`);
    return c.json({ confirmed: true });
  });

  app.on(["GET", "POST"], `${PREFIX}/*`, async (c) => {
    const url = new URL(c.req.url);
    const path = url.pathname.slice(PREFIX.length);
    const method = c.req.method === "POST" ? "POST" : "GET";
    if (!ALLOWED.some((a) => a.method === method && a.path.test(path)) || !QUERY.test(url.search)) {
      throw new ApiError(404, "not_found", "this chain route is not proxied");
    }
    if (deps.chainForward === null) {
      throw new ApiError(503, "chain_unavailable", "no chain configured");
    }
    if (!perIp.take(deps.clientIp(c))) {
      throw new ApiError(429, "rate_limited", "too many chain reads, slow down");
    }
    const body = method === "POST" ? await c.req.arrayBuffer() : undefined;
    if (body !== undefined && body.byteLength > MAX_BODY_BYTES) {
      throw new ApiError(413, "payload_too_large", "request body too large");
    }
    const contentType = c.req.header("content-type");
    const forward = deps.chainForward;
    const res = await forward(`${path}${url.search}`, {
      method,
      ...(body === undefined ? {} : { body }),
      ...(contentType === undefined ? {} : { contentType }),
    }).catch((err: unknown) => {
      if (err instanceof Error && err.name === "TimeoutError") {
        throw new ApiError(504, "chain_timeout", "the chain indexer did not answer in time");
      }
      throw new ApiError(503, "chain_unavailable", "the chain indexer is not reachable");
    });
    return new Response(await res.arrayBuffer(), {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  });
}

/** A `ChainForward` over the indexer's base URL. */
export function indexerForward(
  baseUrl: string,
  projectId: string | undefined,
  doFetch: typeof fetch = fetch,
): ChainForward {
  const base = baseUrl.replace(/\/+$/, "");
  return (path, init) =>
    doFetch(`${base}${path}`, {
      method: init.method,
      headers: {
        ...(projectId === undefined ? {} : { project_id: projectId }),
        ...(init.contentType === undefined ? {} : { "content-type": init.contentType }),
      },
      ...(init.body === undefined ? {} : { body: init.body }),
      signal: AbortSignal.timeout(30_000),
    });
}
