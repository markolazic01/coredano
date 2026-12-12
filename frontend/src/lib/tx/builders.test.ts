import { describe, expect, it } from "vitest";
import { mockTxBuilders, type WalletInputs } from "./builders";

const w: WalletInputs = {
  address: "addr_test1",
  stakeAddress: undefined,
  utxos: [],
  collateral: {
    input: { txHash: "aa", outputIndex: 0 },
    output: {
      address: "addr_test1",
      amount: [{ unit: "lovelace", quantity: "5000000" }],
    },
  },
};

describe("mock builders", () => {
  it("return a different fake CBOR per action", async () => {
    const b = mockTxBuilders();
    const terms = {
      principalAmount: 1n,
      repayAmount: 1n,
      collateralLovelace: 1n,
      durationMs: 1,
    };
    const create = await b.createOffer(w, { terms, expiresAt: 0 });
    expect(create).toMatch(/^84a4[0-9a-f]+$/);
    const repay = await b.repay(w, { loan: {} as never });
    expect(repay).not.toBe(create);
  });
});
