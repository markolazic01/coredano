import fc from "fast-check";
import type { UTxO } from "@meshsdk/common";
import { describe, expect, it } from "vitest";
import { behind, fundsOf, TOKEN_UTXO_MIN_ADA } from "./funds";

const UNIT = "policyusdc";
const utxo = (lovelace: bigint, tokens: [string, bigint][] = []): UTxO => ({
  input: { txHash: "t", outputIndex: 0 },
  output: {
    address: "addr_test1",
    amount: [
      { unit: "lovelace", quantity: lovelace.toString() },
      ...tokens.map(([unit, q]) => ({ unit, quantity: q.toString() })),
    ],
  },
});

describe("wallet funds", () => {
  it("pure ADA is all spendable; a token UTxO keeps its min-ADA", () => {
    const f = fundsOf(
      [utxo(10_000_000n), utxo(3_000_000n, [[UNIT, 500_000_000n]])],
      UNIT,
    );
    expect(f.spendableLovelace).toBe(
      10_000_000n + 3_000_000n - TOKEN_UTXO_MIN_ADA,
    );
    expect(f.principal).toBe(500_000_000n);
    expect(f.hasCollateral).toBe(true);
  });

  it("no pure-ADA UTxO of 5 ADA means no collateral", () => {
    expect(
      fundsOf([utxo(4_000_000n), utxo(9_000_000n, [["other", 1n]])], UNIT)
        .hasCollateral,
    ).toBe(false);
  });

  it("a token UTxO with less than the min keeps all of it", () => {
    expect(
      fundsOf([utxo(1_000_000n, [[UNIT, 1n]])], UNIT).spendableLovelace,
    ).toBe(0n);
  });

  it("an empty wallet has nothing", () => {
    expect(fundsOf([], UNIT)).toEqual({
      spendableLovelace: 0n,
      principal: 0n,
      hasCollateral: false,
    });
  });

  it("spendable never exceeds the total and is never negative (property)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.boolean()),
          { maxLength: 20 },
        ),
        (rows) => {
          const list = rows.map(([l, tok]) => utxo(l, tok ? [[UNIT, 1n]] : []));
          const total = rows.reduce((s, [l]) => s + l, 0n);
          const f = fundsOf(list, UNIT);
          expect(f.spendableLovelace).toBeGreaterThanOrEqual(0n);
          expect(f.spendableLovelace).toBeLessThanOrEqual(total);
        },
      ),
    );
  });
});

describe("behind (TX-8)", () => {
  const at = (txHash: string): UTxO => ({
    input: { txHash, outputIndex: 0 },
    output: {
      address: "addr_test1",
      amount: [{ unit: "lovelace", quantity: "1" }],
    },
  });
  const a = { txHash: "new", until: 100 };

  it("TX-8 waits while the wallet lists no UTxO of the submitted transaction", () => {
    expect(behind([at("old")], [a], 50)).toEqual([a]);
  });
  it("TX-8 caught up once a UTxO of it is listed", () => {
    expect(behind([at("old"), at("new")], [a], 50)).toEqual([]);
  });
  it("TX-8 stops waiting at its deadline (dropped, or no change to the wallet)", () => {
    expect(behind([at("old")], [a], 100)).toEqual([]);
  });
});
