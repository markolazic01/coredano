import { slotAt, timeAt } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { networkOf } from "./chain.js";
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
