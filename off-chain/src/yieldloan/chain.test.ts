import { applyParamsToScript, resolveScriptHash, slotAt, timeAt } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { chainFetcher, horizonOf, networkOf, PREPROD_HORIZON_MS } from "./chain.js";
import blueprint from "../../settings/plutus.json" with { type: "json" };
import { fakeFetcher, testDeployment } from "./test/chain.js";
import type { YieldLoanContext } from "./types.js";

const ctx = (get: () => Promise<unknown>, network: YieldLoanContext["network"] = "devnet") => ({
  deployment: testDeployment,
  fetcher: { ...fakeFetcher([]), get },
  network,
});

describe("networkOf", () => {
  it("knows preprod's clock", async () => {
    expect(await networkOf(ctx(() => Promise.reject(new Error("unused")), "preprod"))).toBe(
      "preprod",
    );
  });

  it("reads a devnet's clock from its genesis", async () => {
    const genesis = { system_start: 1_800_000_000, slot_length: 1, epoch_length: 600 };
    const network = await networkOf(ctx(() => Promise.resolve(genesis)));
    expect(slotAt(network, 1_800_000_100_000)).toBe(100);
    expect(timeAt(network, 0)).toBe(1_800_000_000_000);
  });

  it("fails when the devnet's genesis has no clock", async () => {
    await expect(networkOf(ctx(() => Promise.resolve(null)))).rejects.toThrow("slot clock");
  });
});

describe("horizonOf", () => {
  it("is 36 hours on preprod", async () => {
    const preprod = ctx(() => Promise.reject(new Error("unused")), "preprod");
    expect(await horizonOf(preprod)).toBe(PREPROD_HORIZON_MS);
  });

  it("is 3k/f slots on a devnet, from its genesis", async () => {
    const genesis = { security_param: 10, active_slots_coefficient: 1, slot_length: 1 };
    expect(await horizonOf(ctx(() => Promise.resolve(genesis)))).toBe(30_000);
  });

  it("fails when the devnet's genesis has no security parameter", async () => {
    await expect(horizonOf(ctx(() => Promise.resolve({})))).rejects.toThrow("security parameter");
  });
});

describe("chainFetcher", () => {
  it("states no network, so a devnet or preprod builder accepts it", () => {
    const fetcher = chainFetcher("http://localhost:8787/api/chain/");
    expect("network" in fetcher).toBe(false);
    expect(typeof fetcher.fetchUTxOs).toBe("function");
  });
});

/** Answers like Blockfrost: an output names its reference script by hash only, no script_ref. */
function blockfrostShaped(txHash: string, code: string) {
  const hash = resolveScriptHash(code, "V3");
  const routes: Record<string, unknown> = {
    [`txs/${txHash}/utxos`]: {
      hash: txHash,
      outputs: [
        {
          output_index: 0,
          address: "addr_test1vz0abc",
          amount: [{ unit: "lovelace", quantity: "20000000" }],
          reference_script_hash: hash,
        },
      ],
    },
    [`scripts/${hash}`]: { script_hash: hash, type: "plutusV3" },
    [`scripts/${hash}/cbor`]: { cbor: code },
  };
  const paths: string[] = [];
  const adapter = (config: { url?: string }) => {
    const path = config.url ?? "";
    paths.push(path);
    const data = routes[path];
    return Promise.resolve({
      data: data ?? { status_code: 404 },
      status: data === undefined ? 404 : 200,
      statusText: "",
      headers: {},
      config,
    });
  };
  return { adapter, hash, paths };
}

describe("chainFetcher over a Blockfrost-shaped indexer", () => {
  it("resolves a reference script through /scripts/{hash} and /scripts/{hash}/cbor", async () => {
    const validator = blueprint.validators.find(
      (v) => v.title === "always_succeeds.always_succeeds.spend",
    );
    if (validator === undefined) throw new Error("settings/plutus.json lacks always_succeeds");
    const code = applyParamsToScript(validator.compiledCode, ["5e".repeat(28), ""]);
    const txHash = "ab".repeat(32);
    const { adapter, hash, paths } = blockfrostShaped(txHash, code);
    const fetcher = chainFetcher("http://localhost:8787/api/chain");
    // YaciProvider reads through its axios instance; swap its transport for the fixture.
    (
      fetcher as unknown as { _axiosInstance: { defaults: { adapter: unknown } } }
    )._axiosInstance.defaults.adapter = adapter;
    const [utxo] = await fetcher.fetchUTxOs(txHash);
    expect(utxo?.output.scriptRef).toBeDefined();
    expect(utxo?.output.scriptHash).toBe(hash);
    // The backend's /api/chain allowlist must forward exactly these paths.
    expect(paths).toEqual([`txs/${txHash}/utxos`, `scripts/${hash}`, `scripts/${hash}/cbor`]);
  });
});
