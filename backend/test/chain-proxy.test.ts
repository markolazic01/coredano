import { describe, expect, it } from "vitest";
import { indexerForward, type ChainForward } from "../src/routes/chain-proxy.js";
import { makeApp } from "./helpers.js";

const TX = "ab".repeat(32);

function recorder(status = 200, body = "[]") {
  const calls: { path: string; method: string; contentType: string | undefined }[] = [];
  const forward: ChainForward = (path, init) => {
    calls.push({ path, method: init.method, contentType: init.contentType });
    return Promise.resolve(
      new Response(body, { status, headers: { "content-type": "application/json" } }),
    );
  };
  return { calls, forward };
}

describe("/api/chain/tx-status (QA-5)", () => {
  it("answers 200 { confirmed: false } for a transaction the indexer does not know yet", async () => {
    const { calls, forward } = recorder(404, '{"status_code":404}');
    const { app } = makeApp({ chainForward: forward });
    const res = await app.request(`/api/chain/tx-status/${TX}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ confirmed: false });
    expect(calls.map((c) => c.path)).toEqual([`/txs/${TX}`]);
  });

  it("answers 200 { confirmed: true } once the indexer has it", async () => {
    const { forward } = recorder(200, '{"hash":"x"}');
    const { app } = makeApp({ chainForward: forward });
    const res = await app.request(`/api/chain/tx-status/${TX}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ confirmed: true });
  });

  it("refuses a malformed hash and reports an indexer error", async () => {
    const { app } = makeApp({ chainForward: recorder(500, "{}").forward });
    expect((await app.request("/api/chain/tx-status/xyz")).status).toBe(400);
    expect((await app.request(`/api/chain/tx-status/${TX}`)).status).toBe(502);
  });
});

describe("/api/chain/tx-status (QA-5) without a working chain", () => {
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;

  it("answers 503 chain_unavailable with no indexer configured, or one that is unreachable", async () => {
    const none = makeApp({ chainForward: null }).app;
    const r1 = await none.request(`/api/chain/tx-status/${TX}`);
    expect(r1.status).toBe(503);
    expect(await code(r1)).toBe("chain_unavailable");
    const down: ChainForward = () => Promise.reject(new TypeError("fetch failed"));
    const r2 = await makeApp({ chainForward: down }).app.request(`/api/chain/tx-status/${TX}`);
    expect(r2.status).toBe(503);
    expect(await code(r2)).toBe("chain_unavailable");
  });

  it("shares the per-IP limit with the proxy: the 601st read in a minute is 429", async () => {
    const { app } = makeApp({ chainForward: recorder(404, "{}").forward });
    for (let i = 0; i < 600; i++) await app.request("/api/chain/genesis");
    const res = await app.request(`/api/chain/tx-status/${TX}`);
    expect(res.status).toBe(429);
    expect(await code(res)).toBe("rate_limited");
  });
});

describe("/api/chain proxy", () => {
  it("forwards the reads the transaction builder makes", async () => {
    const { calls, forward } = recorder(200, '{"ok":1}');
    const { app } = makeApp({ chainForward: forward });
    for (const path of [
      "/genesis",
      "/epochs/latest/parameters",
      `/txs/${TX}/utxos`,
      "/addresses/addr_test1qz0abc/utxos?count=100&page=2",
    ]) {
      const res = await app.request(`/api/chain${path}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: 1 });
    }
    expect(calls.map((c) => c.path)).toEqual([
      "/genesis",
      "/epochs/latest/parameters",
      `/txs/${TX}/utxos`,
      "/addresses/addr_test1qz0abc/utxos?count=100&page=2",
    ]);
  });

  it("forwards a position's stake account and its rewards (SDK readStakeAccount)", async () => {
    const { calls, forward } = recorder(200, "[]");
    const { app } = makeApp({ chainForward: forward });
    const stake = "stake_test17r9mmc50gsqcqrvtsv4gvcrr7c3ffcvv7y245ss7u4mjnpqd68uh9";
    for (const path of [`/accounts/${stake}`, `/accounts/${stake}/rewards?order=desc`]) {
      expect((await app.request(`/api/chain${path}`)).status).toBe(200);
    }
    expect(calls).toHaveLength(2);
    expect((await app.request(`/api/chain/accounts/${stake}/history`)).status).toBe(404);
  });

  it("forwards the script reads Mesh makes when an output has only reference_script_hash", async () => {
    const { calls, forward } = recorder();
    const { app } = makeApp({ chainForward: forward });
    const hash = "cd".repeat(28);
    for (const suffix of ["", "/cbor", "/json"]) {
      expect((await app.request(`/api/chain/scripts/${hash}${suffix}`)).status).toBe(200);
    }
    expect(calls.map((c) => c.path)).toEqual([
      `/scripts/${hash}`,
      `/scripts/${hash}/cbor`,
      `/scripts/${hash}/json`,
    ]);
    expect((await app.request(`/api/chain/scripts/${hash}/redeemers`)).status).toBe(404);
  });

  it("forwards script evaluation with its content type", async () => {
    const { calls, forward } = recorder();
    const { app } = makeApp({ chainForward: forward });
    const res = await app.request("/api/chain/utils/txs/evaluate", {
      method: "POST",
      headers: { "content-type": "application/cbor" },
      body: "84a400",
    });
    expect(res.status).toBe(200);
    expect(calls[0]).toEqual({
      path: "/utils/txs/evaluate",
      method: "POST",
      contentType: "application/cbor",
    });
  });

  it("passes the indexer's status through", async () => {
    const { forward } = recorder(404, '{"status_code":404}');
    const { app } = makeApp({ chainForward: forward });
    expect((await app.request(`/api/chain/txs/${TX}/utxos`)).status).toBe(404);
  });

  it("refuses anything outside the allowlist", async () => {
    const { calls, forward } = recorder();
    const { app } = makeApp({ chainForward: forward });
    for (const [method, path] of [
      ["GET", "/accounts/stake_test1u/withdrawals"],
      ["POST", "/tx/submit"],
      ["GET", "/txs/zz/utxos"],
      ["GET", "/genesis?x=<script>"],
      ["GET", "/../admin"],
    ] as const) {
      const res = await app.request(`/api/chain${path}`, { method });
      expect(res.status).toBe(404);
    }
    expect(calls).toEqual([]);
  });

  it("answers 503 without an indexer", async () => {
    const { app } = makeApp({ chainForward: null });
    expect((await app.request("/api/chain/genesis")).status).toBe(503);
  });

  it("answers 503 when the indexer is unreachable", async () => {
    const down: ChainForward = () => Promise.reject(new TypeError("fetch failed"));
    const { app } = makeApp({ chainForward: down });
    const res = await app.request("/api/chain/genesis");
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "chain_unavailable",
    );
  });

  it("rate-limits each IP", async () => {
    const { forward } = recorder();
    const { app } = makeApp({ chainForward: forward });
    const statuses: number[] = [];
    for (let i = 0; i < 601; i++) statuses.push((await app.request("/api/chain/genesis")).status);
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.filter((s) => s === 200)).toHaveLength(600);
  });

  it("rejects an oversized evaluation body", async () => {
    const { forward } = recorder();
    const { app } = makeApp({ chainForward: forward });
    const res = await app.request("/api/chain/utils/txs/evaluate", {
      method: "POST",
      body: "a".repeat(40_000),
    });
    expect(res.status).toBe(413);
  });
});

describe("indexerForward", () => {
  it("adds the project id and keeps the key out of the path", async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fake = ((url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return Promise.resolve(new Response("{}"));
    }) as typeof fetch;
    await indexerForward(
      "https://example.test/api/v0/",
      "secret-id",
      fake,
    )("/genesis", {
      method: "GET",
    });
    expect(seen[0]).toEqual({
      url: "https://example.test/api/v0/genesis",
      headers: { project_id: "secret-id" },
    });
  });
});

describe("/api/chain proxy timeouts (SUB-2)", () => {
  it("answers 504 chain_timeout when the indexer does not answer in time", async () => {
    const forward: ChainForward = () =>
      Promise.reject(new DOMException("timed out", "TimeoutError"));
    const res = await makeApp({ chainForward: forward }).app.request("/api/chain/genesis");
    expect(res.status).toBe(504);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("chain_timeout");
  });
});
