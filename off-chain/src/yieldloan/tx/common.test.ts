// How a failed build reaches the caller (tx/common.ts): a wallet short of ADA gets
// `insufficient-funds` (the UI offers test ADA), anything else is a `chain` error, and the
// SDK's own refusals pass through unchanged.
import { output } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { addresses } from "../test/fixtures.js";
import { Scenario } from "../test/scenario.js";
import type { Ctx } from "../types.js";
import { build } from "./common.js";
import { refused } from "../test/refused.js";

const pay = (lovelace: bigint) => [
  output({ address: addresses.other, value: { lovelace }, label: "payment" }),
];

describe("build: errors in the SDK's words", () => {
  it("passes: a payment the wallet can cover builds", async () => {
    const s = new Scenario();
    const built = await build(s.ctx, s.wallet("lender"), pay(2_000_000n), {
      positionId: "",
      scripts: false,
    });
    expect(built.cbor.length).toBeGreaterThan(0);
  });

  it("fails insufficient-funds: more ADA than the wallet holds", async () => {
    const s = new Scenario();
    const e = await refused(
      build(s.ctx, s.wallet("lender"), pay(10n ** 15n), { positionId: "", scripts: false }),
    );
    expect(e.code).toBe("insufficient-funds");
    expect(e.detail).toBe("ADA");
  });

  it("fails chain: the node cannot be read", async () => {
    const s = new Scenario();
    const down: Ctx = {
      ...s.ctx,
      fetcher: {
        ...s.ctx.fetcher,
        fetchProtocolParameters: () => Promise.reject(new Error("node down")),
      },
    };
    const e = await refused(
      build(down, s.wallet("lender"), pay(2_000_000n), { positionId: "", scripts: false }),
    );
    expect(e.code).toBe("chain");
    expect(e.message).toMatch(/^the transaction did not build: /);
  });
});
