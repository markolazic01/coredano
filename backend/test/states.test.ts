// Explicit states added by the dangling-state fixes: store bookkeeping, the deployment source,
// error classification for the faucet and the submit relay, jobs' retry schedule, the SDK's
// deployer-key check and the chain reader's stake scan.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { scriptAddress, type Credential } from "../src/cardano/address.js";
import { createBlockfrostChain, type Fetch } from "../src/chain/blockfrost.js";
import { ChainError } from "../src/chain/types.js";
import { deploymentSource } from "../src/deployment.js";
import { RETRY_MS, every, nextDelay } from "../src/jobs.js";
import { createLogger } from "../src/logger.js";
import { refreshStakingYield } from "../src/market/staking.js";
import { faucetError, submitError } from "../src/routes/relay.js";
import { loadSdk } from "../src/sdk.js";
import { SCHEMA_VERSION, Store } from "../src/store.js";
import {
  FakeChain,
  LOAN as SCRIPT_HASH,
  deployment,
  h,
  id,
  offerDatum,
  position,
} from "./fakes.js";
import { makeApp } from "./helpers.js";

const logger = createLogger("silent");
const ref = (byte: string) => ({ txHash: h(byte, 32), outputIndex: 0 });

describe("store bookkeeping", () => {
  const pid = id("a1");
  const pos = () => position(pid, offerDatum(), ref("01"));
  const at = (slot: number) => ({ txHash: h("01", 32), slot, time: slot * 1000 });

  it("rebuilds a file written by an older schema", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-db-"));
    const path = join(dir, "old.sqlite");
    const old = new Store(path);
    old.upsertLive(pos(), at(1));
    old.setMeta("schema_version", "2");
    old.close();
    const reopened = new Store(path);
    expect(reopened.getPosition(pid)).toBeNull();
    expect(reopened.meta("schema_version")).toBe(SCHEMA_VERSION);
    reopened.close();
  });

  it("keeps the rows of the current schema across a reopen", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-db-"));
    const path = join(dir, "v1.sqlite");
    const first = new Store(path);
    first.upsertLive(pos(), at(1));
    first.close();
    const reopened = new Store(path);
    expect(reopened.getPosition(pid)?.position).toEqual(pos());
    reopened.close();
  });

  it("clears chain data when bound to another deployment, not on first bind or the same one", () => {
    const store = new Store();
    expect(store.bindDeployment("a")).toBe(false);
    store.upsertLive(pos(), at(1));
    store.putStakeRewards(h("12", 28), [{ epoch: 1, lovelace: 1n }]);
    expect(store.bindDeployment("a")).toBe(false);
    expect(store.getPosition(pid)).not.toBeNull();
    expect(store.bindDeployment("b")).toBe(true);
    expect(store.getPosition(pid)).toBeNull();
    expect(store.stakeRewards(h("12", 28))).toEqual([]);
  });

  it("refuses an event without a real transaction hash (IDX-3)", () => {
    const store = new Store();
    expect(() => {
      store.addEvent(pid, "closed", { txHash: "", slot: 1, time: 1 }, 0, {});
    }).toThrow(/not a tx hash/);
  });

  it("keeps scanned loan stakes through a rollback, and forgets them on a chain reset", () => {
    const store = new Store();
    const stake: Credential = { type: "script", hash: h("5a", 28) };
    store.addLoanStakes([stake]);
    store.setMeta("stake_cursor", h("aa", 32));
    store.rollbackAfter(-1);
    expect(store.loanStakes()).toEqual([stake]);
    expect(store.meta("stake_cursor")).toBeNull();
    store.resetChainData();
    expect(store.loanStakes()).toEqual([]);
  });

  it("serves the offers book from memory until the next write, then re-reads it", () => {
    const store = new Store();
    store.upsertLive(pos(), at(1));
    const first = store.offers();
    expect(store.offers()).toBe(first);
    expect(store.viewData(first)).toBe(store.viewData(first));
    const other = position(id("b2"), offerDatum(), ref("02"));
    store.upsertLive(other, at(2));
    expect(store.offers().map((r) => r.id)).toEqual([pid, id("b2")]);
    store.addEvent(pid, "created", at(1), 0, {});
    expect(store.viewData(store.offers()).events.get(pid)).toHaveLength(1);
    store.closePosition(pid, at(3));
    expect(store.offers().map((r) => r.id)).toEqual([id("b2")]);
  });

  it("keeps the parsed position while its stored JSON is unchanged, re-parses a new one", () => {
    const store = new Store();
    store.upsertLive(pos(), at(1));
    const a = store.getPosition(pid)?.position;
    expect(store.getPosition(pid)?.position).toBe(a);
    store.upsertLive(position(pid, offerDatum({ rewardsTo: h("31", 28) }), ref("03")), at(4));
    expect(store.getPosition(pid)?.position.datum.terms.rewardsTo).toBe(h("31", 28));
  });

  it("joins a nested transaction to the outer one, and rolls both back on a throw", () => {
    const store = new Store();
    expect(() =>
      store.transaction(() => {
        store.transaction(() => {
          store.upsertLive(pos(), at(1));
        });
        throw new Error("abort");
      }),
    ).toThrow("abort");
    expect(store.getPosition(pid)).toBeNull();
  });
});

describe("deploymentSource (IDX-7)", () => {
  it("reads nothing until deployed, then follows the file as it changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-dep-"));
    const path = join(dir, "devnet.json");
    const errors: Error[] = [];
    const read = deploymentSource(path, (e) => errors.push(e));
    expect(read()).toBeNull();
    writeFileSync(path, JSON.stringify(deployment));
    expect(read()).toEqual(deployment);
    const redeployed = { ...deployment, deployedAt: "2026-12-14T09:00:00Z" };
    writeFileSync(path, JSON.stringify(redeployed));
    utimesSync(path, new Date(), new Date(Date.now() + 5000));
    expect(read()?.deployedAt).toBe(redeployed.deployedAt);
    writeFileSync(path, "{half");
    utimesSync(path, new Date(), new Date(Date.now() + 10_000));
    expect(read()).toBeNull();
    expect(errors).toHaveLength(1);
    rmSync(path);
    expect(read()).toBeNull();
  });
});

describe("faucet errors (FAU-1)", () => {
  it.each([
    [new Error("no mnemonic: run keygen"), 503, "faucet_unavailable"],
    [new Error("UTxO Balance Insufficient"), 503, "faucet_empty"],
    [new Error("the deployer has no UTxOs"), 503, "faucet_empty"],
    [new Error(`transaction ${h("ab", 32)} was not confirmed`), 504, "faucet_timeout"],
    [new ChainError(500, "boom"), 503, "chain_unavailable"],
    [new TypeError("fetch failed"), 503, "chain_unavailable"],
    [new DOMException("timed out", "TimeoutError"), 503, "chain_unavailable"],
    [new Error("script evaluation failed"), 502, "faucet_failed"],
  ])("maps %s to %i %s", (err, status, code) => {
    expect(faucetError(err)).toMatchObject({ status, code });
  });

  it("answers 503 faucet_empty and refunds the quota", async () => {
    const { app } = makeApp({ faucet: () => Promise.reject(new Error("Insufficient funds")) });
    const body = JSON.stringify({
      address: "addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz",
    });
    const init = { method: "POST", body, headers: { "content-type": "application/json" } };
    for (let i = 0; i < 3; i++) {
      const res = await app.request("/api/faucet", init);
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("faucet_empty");
    }
  });
});

describe("submit errors (SUB-1)", () => {
  it.each([
    [new ChainError(400, '{"error":"BadInputsUTxO"}'), 400, "submit_rejected"],
    [new ChainError(422, "bad"), 400, "submit_rejected"],
    [new ChainError(429, "slow down"), 503, "chain_busy"],
    [new ChainError(402, "over quota"), 503, "chain_unavailable"],
    [new ChainError(403, "bad project"), 503, "chain_unavailable"],
    [new ChainError(500, "ConwayUtxowFailure (ApplyTxError [...])"), 400, "submit_rejected"],
    [new ChainError(502, "upstream down"), 502, "submit_failed"],
    [new ChainError(502, "submit: unexpected response shape"), 502, "submit_failed"],
    [new TypeError("fetch failed"), 502, "submit_failed"],
    [new DOMException("timed out", "TimeoutError"), 502, "submit_failed"],
  ])("maps %s to %i %s", (err, status, code) => {
    expect(submitError(err)).toMatchObject({ status, code });
  });
});

describe("jobs retry schedule (JOB-1)", () => {
  it("waits the interval after a success, and RETRY_MS doubling up to it after misses", () => {
    fc.assert(
      fc.property(fc.nat({ max: 50 }), fc.integer({ min: 1, max: 1e8 }), (misses, interval) => {
        const delay = nextDelay(misses, interval);
        if (misses === 0) expect(delay).toBe(interval);
        else {
          expect(delay).toBe(Math.min(interval, RETRY_MS * 2 ** (misses - 1)));
          expect(delay).toBeLessThanOrEqual(nextDelay(misses + 1, interval));
        }
        expect(delay).toBeGreaterThan(0);
      }),
      { seed: 42 },
    );
  });

  it("retries an empty run soon instead of waiting the whole interval", async () => {
    let runs = 0;
    const stop = every(
      "empty",
      60_000,
      () => {
        runs++;
        return Promise.resolve(runs < 3 ? "empty" : "ok");
      },
      logger,
      5,
    );
    await new Promise((r) => setTimeout(r, 60));
    stop();
    expect(runs).toBe(3);
  });

  it("reports an empty staking history as empty, a filled one as ok", async () => {
    const chain = new FakeChain();
    const store = new Store();
    expect(await refreshStakingYield(chain, store)).toBe("empty");
    chain.epochs = [{ epoch: 1, rewards: 1n, activeStake: 10n }];
    expect(await refreshStakingYield(chain, store)).toBe("ok");
  });
});

describe("loadSdk deployer key (FAU-1)", () => {
  const sdkDir = (loadEnv: string) => {
    const dir = mkdtempSync(join(tmpdir(), "yl-sdk-"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.js"), "export function decodePosition() { return null; }\n");
    writeFileSync(
      join(dir, "node.js"),
      `export async function faucet() { return ""; }\nexport function loadEnv() { ${loadEnv} }\n`,
    );
    return dir;
  };

  it("disables the faucet without a mnemonic, so it answers 503 faucet_unavailable", async () => {
    expect((await loadSdk(sdkDir("return { deployerMnemonic: [] };"), logger)).faucet).toBeNull();
    expect((await loadSdk(sdkDir("throw new Error('bad env');"), logger)).faucet).toBeNull();
  });

  it("keeps it with a mnemonic", async () => {
    const sdk = await loadSdk(sdkDir("return { deployerMnemonic: ['abandon'] };"), logger);
    expect(typeof sdk.faucet).toBe("function");
  });
});

describe("stake scan on an indexer asked by address (IDX-1)", () => {
  const BASE = "http://yaci/api/v1";
  const offers = scriptAddress(SCRIPT_HASH, null);
  const stakeA = { type: "key" as const, hash: h("5a", 28) };
  const stakeB = { type: "script" as const, hash: h("5b", 28) };
  const pages: Record<string, unknown> = {
    [`/addresses/${offers}/transactions?order=desc&count=2&page=1`]: [
      { tx_hash: h("e3", 32) },
      { tx_hash: h("e2", 32) },
    ],
    [`/addresses/${offers}/transactions?order=desc&count=2&page=2`]: [{ tx_hash: h("e1", 32) }],
    [`/txs/${h("e3", 32)}/utxos`]: {
      inputs: [],
      outputs: [
        { output_index: 0, address: scriptAddress(SCRIPT_HASH, stakeA), amount: [] },
        {
          output_index: 1,
          address: "addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz",
        },
      ],
    },
    [`/txs/${h("e2", 32)}/utxos`]: {
      inputs: [],
      outputs: [{ output_index: 0, address: scriptAddress(SCRIPT_HASH, stakeB) }],
    },
    [`/txs/${h("e1", 32)}/utxos`]: { inputs: [], outputs: [{ output_index: 0, address: offers }] },
  };
  const fetchFrom =
    (seen: string[]): Fetch =>
    (url) => {
      const path = url.slice(BASE.length);
      seen.push(path);
      const body = pages[path];
      return Promise.resolve(
        body === undefined ? new Response("", { status: 404 }) : Response.json(body),
      );
    };

  it("collects the stakes of script base-address outputs, newest first, back to the cursor", async () => {
    const seen: string[] = [];
    const reader = createBlockfrostChain({
      baseUrl: BASE,
      fetch: fetchFrom(seen),
      pageSize: 2,
      byAddress: true,
    });
    expect(await reader.scriptStakes(SCRIPT_HASH, null)).toEqual({
      stakes: [stakeA, stakeB],
      cursor: h("e3", 32),
    });
    seen.length = 0;
    expect(await reader.scriptStakes(SCRIPT_HASH, h("e2", 32))).toEqual({
      stakes: [stakeA],
      cursor: h("e3", 32),
    });
    expect(seen.some((p) => p.includes("page=2"))).toBe(false);
    expect(await reader.scriptStakes(SCRIPT_HASH, h("e3", 32))).toEqual({
      stakes: [],
      cursor: h("e3", 32),
    });
  });

  it("makes no call on an indexer with a script-credential query", async () => {
    const seen: string[] = [];
    const reader = createBlockfrostChain({ baseUrl: BASE, fetch: fetchFrom(seen) });
    expect(await reader.scriptStakes(SCRIPT_HASH, "x")).toEqual({ stakes: [], cursor: "x" });
    expect(seen).toEqual([]);
  });

  it("reads a transaction's outputs in the Mesh UTxO shape", async () => {
    const reader = createBlockfrostChain({ baseUrl: BASE, fetch: fetchFrom([]) });
    expect((await reader.txUtxos(h("e3", 32))).outputs).toEqual([
      {
        input: { txHash: h("e3", 32), outputIndex: 0 },
        output: { address: scriptAddress(SCRIPT_HASH, stakeA), amount: [] },
      },
    ]);
  });
});

describe("spender scan depth (IDX-3)", () => {
  it("pages back past the scan depth to the creating transaction instead of giving up", async () => {
    const BASE = "http://yaci/api/v1";
    const addr = "addr_test1wloan";
    const created = h("c7", 32);
    const pages: Record<string, unknown> = {
      [`/txs/${created}/utxos`]: { inputs: [], outputs: [{ output_index: 0, address: addr }] },
      [`/addresses/${addr}/transactions?order=desc&count=1&page=1`]: [{ tx_hash: h("f8", 32) }],
      [`/addresses/${addr}/transactions?order=desc&count=1&page=2`]: [{ tx_hash: h("f7", 32) }],
      [`/addresses/${addr}/transactions?order=desc&count=1&page=3`]: [{ tx_hash: created }],
      [`/txs/${h("f8", 32)}/utxos`]: { inputs: [], outputs: [] },
      [`/txs/${h("f7", 32)}/utxos`]: {
        inputs: [{ tx_hash: created, output_index: 0 }],
        outputs: [],
      },
      [`/txs/${h("f7", 32)}`]: { hash: h("f7", 32), slot: 5, block_height: 1, block_time: 9 },
    };
    const fetch: Fetch = (url) => {
      const body = pages[url.slice(BASE.length)];
      return Promise.resolve(
        body === undefined ? new Response("", { status: 404 }) : Response.json(body),
      );
    };
    const reader = createBlockfrostChain({
      baseUrl: BASE,
      fetch,
      byAddress: true,
      spentScanDepth: 1,
    });
    expect(await reader.spentBy({ txHash: created, outputIndex: 0 }, SCRIPT_HASH)).toEqual({
      txHash: h("f7", 32),
      slot: 5,
      time: 9000,
    });
    // Back at the creating transaction with no spender: unspent, not "too old to find".
    expect(await reader.spentBy({ txHash: created, outputIndex: 1 }, SCRIPT_HASH)).toBeNull();
  });
});
