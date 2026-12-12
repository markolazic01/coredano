// The protocol price record (spec 4.3, INTERFACES.md 1.2): a ContractsLibrary SettingsDatum
// holding a PriceRecord, found by its NFT.
import { describe, expect, it } from "vitest";
import type { ChainUtxo } from "../src/chain/types.js";
import { adaPrice, decodePriceDatum, findPrice } from "../src/price/record.js";
import { bytes, constr, int, priceDatum, priceRecord } from "./cbor.js";
import { deployment, h } from "./fakes.js";

const NFT = deployment.price.policyId + deployment.price.tokenName;
const utxo = (datum: string | undefined, nft = "1", tx = "a1"): ChainUtxo => ({
  input: { txHash: h(tx, 32), outputIndex: 0 },
  output: {
    address: deployment.price.address,
    amount: [
      { unit: "lovelace", quantity: "2000000" },
      { unit: NFT, quantity: nft },
    ],
    ...(datum === undefined ? {} : { plutusData: datum }),
  },
});

describe("decodePriceDatum", () => {
  it("reads the current record and no pending one", () => {
    expect(decodePriceDatum(priceDatum(priceRecord(450_000, 1, 1000), null, null))).toEqual({
      current: { num: 450_000n, den: 1n, asOf: 1000 },
      next: null,
      nextApply: null,
    });
  });

  it("SM-PR02 reads a pending proposal and when it applies", () => {
    const d = priceDatum(priceRecord(450_000, 1, 1000), priceRecord(460_000, 1, 2000), 2500);
    expect(decodePriceDatum(d)).toMatchObject({
      next: { num: 460_000n, den: 1n, asOf: 2000 },
      nextApply: 2500,
    });
  });

  it.each([
    ["num 0", priceRecord(0, 1, 1)],
    ["den 0", priceRecord(1, 0, 1)],
    ["a negative num", priceRecord(-1, 1, 1)],
    ["a negative as_of", priceRecord(1, 1, -1)],
    ["a fourth field", constr(0, int(1), int(1), int(1), int(1))],
    ["another constructor", constr(1, int(1), int(1), int(1))],
    ["bytes", constr(0, bytes("aa"), int(1), int(1))],
  ])("SM-PR01 refuses a record with %s", (_label, record) => {
    expect(() => decodePriceDatum(priceDatum(record, null, null))).toThrow();
  });

  it("refuses an as_of beyond safe integers", () => {
    expect(() =>
      decodePriceDatum(
        priceDatum(priceRecord(1, 1, 0), null, null).replace(int(0), int(2n ** 60n)),
      ),
    ).toThrow(/out of range/);
  });

  it("SM-PR01 refuses a pending value that is not a price record", () => {
    expect(() =>
      decodePriceDatum(priceDatum(priceRecord(1, 1, 1), priceRecord(0, 1, 1), 1)),
    ).toThrow();
  });
});

describe("findPrice", () => {
  const good = priceDatum(priceRecord(450_000, 1, 1000), null, null);

  it("NP-18 takes the one UTxO holding the price NFT with a record", () => {
    const found = findPrice([utxo(good)], NFT);
    expect(found?.state.current.num).toBe(450_000n);
  });

  it("NP-18 ignores a record without the NFT, with two of it, or without a datum", () => {
    expect(findPrice([utxo(good, "0")], NFT)).toBeNull();
    expect(findPrice([utxo(good, "2")], NFT)).toBeNull();
    expect(findPrice([utxo(undefined)], NFT)).toBeNull();
    expect(findPrice([utxo("d87980")], NFT)).toBeNull();
    expect(findPrice([], NFT)).toBeNull();
  });

  it("trusts no ambiguous record: two candidates is none", () => {
    expect(findPrice([utxo(good, "1", "a1"), utxo(good, "1", "a2")], NFT)).toBeNull();
  });
});

describe("adaPrice", () => {
  it("is whole principal units per ADA", () => {
    expect(adaPrice({ num: 450_000n, den: 1n }, 6)).toBe(0.45);
    expect(adaPrice({ num: 9n, den: 20n }, 0)).toBe(0.45);
  });
});
