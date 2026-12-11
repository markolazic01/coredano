import { slotAt, timeAt } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { chainFetcher, horizonOf, networkOf, PREPROD_HORIZON_MS } from "./chain.js";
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
