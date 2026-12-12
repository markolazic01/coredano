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

describe("mock builders (INTERFACES 3.4 BuiltTx)", () => {
  it("return a different fake CBOR per action, and the new position's id on create", async () => {
    const b = mockTxBuilders("ab".repeat(28));
    const create = await b.create(w, {
      terms: {
        principalAmount: 1n,
        ratioBps: 30_000,
        minCollateralLovelace: 1n,
        termMs: 1,
        end: { kind: "payBack" },
        rewardsTo: null,
        proceedsTo: null,
      },
      expiresAt: 0,
      pool: "pool1",
    });
    expect(create.cbor).toMatch(/^84a4[0-9a-f]+$/);
    expect(create.positionId).toBe("ab".repeat(28));
    const repay = await b.repay(w, { positionId: "cd" });
    expect(repay.cbor).not.toBe(create.cbor);
    expect(repay).toMatchObject({
      positionId: "cd",
      validFrom: null,
      validTo: null,
    });
  });
});
