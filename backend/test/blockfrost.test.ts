import { describe, expect, it } from "vitest";
import { createBlockfrostChain, type Fetch } from "../src/chain/blockfrost.js";
import { scriptAddress } from "../src/cardano/address.js";
import { ChainError } from "../src/chain/types.js";
import { LOAN as SCRIPT_HASH, h } from "./fakes.js";
import { STAKE, responses } from "./fixtures/blockfrost.js";

const BASE = "http://localhost:8080/api/v1/";

function fixtureFetch(seen: { url: string; init: RequestInit | undefined }[] = []): Fetch {
  return (url, init) => {
    seen.push({ url, init });
    const path = url.slice(BASE.length - 1);
    if (path === "/tx/submit") return Promise.resolve(Response.json(h("cc", 32)));
    if (path === "/blocks/500") return Promise.resolve(new Response("boom", { status: 500 }));
    const body = responses[path];
    if (body === undefined)
      return Promise.resolve(Response.json({ status_code: 404 }, { status: 404 }));
    return Promise.resolve(Response.json(body));
  };
}

const chain = (fetch: Fetch = fixtureFetch()) =>
  createBlockfrostChain({ baseUrl: BASE, fetch, pageSize: 2, projectId: "preprodX" });

describe("Blockfrost chain reader", () => {
  it("reads the tip in milliseconds and sends the project id", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    expect(await chain(fixtureFetch(seen)).tip()).toEqual({
      height: 7,
      hash: h("b7", 32),
      slot: 700,
      time: 1765411200000,
    });
    expect(seen[0]?.init?.headers).toMatchObject({ project_id: "preprodX" });
  });

  it("returns null for an unknown block and throws on a server error", async () => {
    expect(await chain().blockAt(99)).toBeNull();
    expect((await chain().blockAt(7))?.slot).toBe(700);
    await expect(chain().blockAt(500)).rejects.toThrow(ChainError);
  });

  it("reads the script's addresses one by one when the indexer has no credential query", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    const yaci = createBlockfrostChain({
      baseUrl: BASE,
      fetch: fixtureFetch(seen),
      pageSize: 2,
      byAddress: true,
    });
    const stake = { type: "key" as const, hash: h("5a", 28) };
    await yaci.scriptUtxos(SCRIPT_HASH, [stake]);
    const paths = seen.map((s) => s.url.slice(BASE.length - 1).split("?")[0]);
    expect(paths).toEqual([
      `/addresses/${scriptAddress(SCRIPT_HASH, null)}/utxos`,
      `/addresses/${scriptAddress(SCRIPT_HASH, stake)}/utxos`,
    ]);
  });

  it("pages through the script UTxOs into the Mesh UTxO shape", async () => {
    const utxos = await chain().scriptUtxos(SCRIPT_HASH, []);
    expect(utxos).toHaveLength(3);
    expect(utxos[0]).toEqual({
      input: { txHash: h("c1", 32), outputIndex: 0 },
      output: {
        address: "addr_test1zpscript",
        amount: [
          { unit: "lovelace", quantity: "2000000" },
          { unit: SCRIPT_HASH + h("c1", 32), quantity: "1" },
        ],
        dataHash: h("dd", 32),
        plutusData: "d8799f00ff",
      },
    });
    expect(utxos[1]?.output.dataHash).toBeUndefined();
    expect(utxos[2]?.output).toMatchObject({ scriptHash: h("ab", 28) });
    expect(utxos[2]?.output.plutusData).toBeUndefined();
  });

  it("finds the spender from consumed_by_tx", async () => {
    expect(await chain().spentBy({ txHash: h("c1", 32), outputIndex: 0 }, SCRIPT_HASH)).toEqual({
      txHash: h("f1", 32),
      slot: 650,
      time: 1765411150000,
    });
    expect(await chain().spentBy({ txHash: h("c1", 32), outputIndex: 1 }, SCRIPT_HASH)).toBeNull();
  });

  it("scans the script's transactions when consumed_by_tx is not served", async () => {
    expect(
      await chain().spentBy({ txHash: h("c2", 32), outputIndex: 0 }, SCRIPT_HASH),
    ).toMatchObject({
      txHash: h("f2", 32),
    });
    expect(await chain().spentBy({ txHash: h("c2", 32), outputIndex: 5 }, SCRIPT_HASH)).toBeNull();
  });

  it("scans the output's own address on an indexer without a credential query", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    const yaci = createBlockfrostChain({
      baseUrl: BASE,
      fetch: fixtureFetch(seen),
      byAddress: true,
    });
    expect(await yaci.spentBy({ txHash: h("c2", 32), outputIndex: 0 }, SCRIPT_HASH)).toMatchObject({
      txHash: h("f2", 32),
    });
    expect(seen.some((s) => s.url.includes("/addresses/addr_test1wloan/transactions"))).toBe(true);
    expect(seen.some((s) => s.url.includes("/addresses/script"))).toBe(false);
  });

  it("sums rewards and active stake across pools per epoch", async () => {
    expect(await chain().epochStakes(3)).toEqual([
      { epoch: 8, rewards: 400000000n, activeStake: 1000000000000n },
      { epoch: 9, rewards: 1600000000n, activeStake: 4000000000000n },
    ]);
  });

  it("sums an account's rewards per epoch, empty for an unknown account", async () => {
    expect(await chain().accountRewards(STAKE)).toEqual([
      { epoch: 8, lovelace: 1200000n },
      { epoch: 9, lovelace: 2000000n },
    ]);
    expect(await chain().accountRewards("stake_test1unknown")).toEqual([]);
  });

  it("submits CBOR bytes and returns the hash", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    expect(await chain(fixtureFetch(seen)).submitTx("84a400")).toBe(h("cc", 32));
    expect(seen[0]?.init?.method).toBe("POST");
    expect(seen[0]?.init?.headers).toMatchObject({ "Content-Type": "application/cbor" });
  });

  it("surfaces a rejected submission and an unexpected body", async () => {
    const rejecting: Fetch = () =>
      Promise.resolve(new Response('{"error":"ValueNotConserved"}', { status: 400 }));
    await expect(chain(rejecting).submitTx("84")).rejects.toThrow(/ValueNotConserved/);
    const odd: Fetch = () => Promise.resolve(Response.json({ nope: 1 }));
    await expect(chain(odd).submitTx("84")).rejects.toThrow(/unexpected response/);
    await expect(chain(odd).tip()).rejects.toThrow(/unexpected response shape/);
  });

  it("accepts the hash as bare text, as some Blockfrost-compatible servers send it", async () => {
    const text: Fetch = () => Promise.resolve(new Response(`${h("cc", 32)}\n`));
    expect(await chain(text).submitTx("84")).toBe(h("cc", 32));
  });

  it("gives up on a silent upstream instead of hanging", async () => {
    const silent: Fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("timed out", "TimeoutError"));
        });
      });
    const reader = createBlockfrostChain({ baseUrl: BASE, fetch: silent, timeoutMs: 20 });
    await expect(reader.tip()).rejects.toThrow(/timed out/);
  });

  it("treats a missing tx as an error", async () => {
    await expect(chain().txPoint(h("00", 32))).rejects.toThrow(/not found/);
    expect(await chain().txPoint(h("f4", 32))).toEqual({
      txHash: h("f4", 32),
      slot: 700,
      time: 1765411200000,
    });
  });
});
