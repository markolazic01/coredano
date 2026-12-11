import { mConStr, serializeData, type Data } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { bech32Address, DataError, decodeAddress, decodeBool, parseDatum } from "./data.js";
import {
  decodeLoanTerms,
  decodePositionDatum,
  decodeSettingsDatum,
  encodeActiveDatum,
  encodeLoanTerms,
  encodeOfferDatum,
  encodeSettingsDatum,
  mintAction,
  payoutTag,
  spendAction,
  type ProtocolSettings,
} from "./datum.js";
import { positionName } from "./position.js";
import { borrowerAddress, hash28, lenderKey, routerScript, terms } from "./test/fixtures.js";

const roundTrip = (data: Data) => parseDatum(serializeData(data));

describe("positionName", () => {
  // Vectors from on-chain/lib/yieldloan/position.ak.
  const txHash = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
  it.each([
    [0, "43ad75d45f7db29680da9255037d1efc023caed83a69a1d6f7b3a330b9383f9e"],
    [1, "9bed81064eb4c2cc5f970689e92b53bfc6ea7072a98b04095dd1792e7befa5d6"],
    [24, "fc9ea1787d6e27c1479c1e065670c92a89b7d48cdbd5f3e64c0908ce077bcbdd"],
  ])("matches the Aiken vector for index %i", (outputIndex, expected) => {
    expect(positionName({ txHash, outputIndex })).toBe(expected);
  });
});

describe("LoanTerms codec", () => {
  it("round-trips terms with a key stake credential", () => {
    expect(decodeLoanTerms(roundTrip(encodeLoanTerms(terms)))).toEqual(terms);
  });

  it("round-trips a script stake credential and an enterprise lender address", () => {
    const scriptTerms = {
      ...terms,
      lenderAddress: bech32Address(lenderKey, null),
      lenderStake: routerScript,
    };
    expect(decodeLoanTerms(roundTrip(encodeLoanTerms(scriptTerms)))).toEqual(scriptTerms);
  });

  it("encodes Credential Script as constructor 1", () => {
    const encoded = roundTrip(encodeLoanTerms({ ...terms, lenderStake: routerScript }));
    expect(
      JSON.stringify(encoded, (_k, v: unknown) => (typeof v === "bigint" ? Number(v) : v)),
    ).toContain(`{"constructor":1,"fields":[{"bytes":"${routerScript.hash}"}]}`);
  });

  it("rejects terms with a missing field", () => {
    expect(() => decodeLoanTerms(roundTrip({ alternative: 0, fields: [1n] }))).toThrow(DataError);
  });

  it("rejects a pointer stake credential", () => {
    const pointer = {
      alternative: 0,
      fields: [
        { alternative: 0, fields: [hash28("a1")] },
        { alternative: 0, fields: [{ alternative: 1, fields: [1n, 2n, 3n] }] },
      ],
    };
    expect(() => decodeAddress(roundTrip(pointer))).toThrow(DataError);
  });
});

describe("PositionDatum codec", () => {
  it("round-trips an Offer (constructor 0)", () => {
    const decoded = decodePositionDatum(roundTrip(encodeOfferDatum(terms, 1_700_000_000_000)));
    expect(decoded).toEqual({ kind: "offer", terms, expiresAt: 1_700_000_000_000 });
  });

  it("round-trips an Active (constructor 1)", () => {
    const active = {
      terms,
      borrowerAddress,
      reserveLovelace: 2_000_000n,
      repayFrom: 10,
      defaultFrom: 20,
    };
    expect(decodePositionDatum(roundTrip(encodeActiveDatum(active)))).toEqual({
      kind: "active",
      ...active,
    });
  });

  it("rejects an unknown constructor", () => {
    expect(() => decodePositionDatum(roundTrip({ alternative: 2, fields: [] }))).toThrow(DataError);
  });

  it("rejects a time beyond the safe integer range", () => {
    const huge = { alternative: 0, fields: [encodeLoanTerms(terms), 2n ** 60n] };
    expect(() => decodePositionDatum(roundTrip(huge))).toThrow(DataError);
  });

  it("rejects bytes that are not Plutus data", () => {
    expect(() => parseDatum("ff00")).toThrow(DataError);
  });
});

describe("redeemers", () => {
  it.each([
    [spendAction.cancelOffer(), 0, []],
    [spendAction.acceptOffer(7n), 1, [{ int: 7n }]],
    [spendAction.repay(), 2, []],
    [spendAction.claimDefault(), 3, []],
    [mintAction.burnPosition(), 1, []],
  ])("uses the INTERFACES.md constructor index", (data, index, fields) => {
    expect(roundTrip(data)).toEqual({ constructor: BigInt(index), fields });
  });

  it("MintPosition carries the seed output reference", () => {
    const seed = { txHash: "ab".repeat(32), outputIndex: 3 };
    expect(roundTrip(mintAction.mintPosition(seed))).toEqual({
      constructor: 0n,
      fields: [{ constructor: 0n, fields: [{ bytes: seed.txHash }, { int: 3n }] }],
    });
  });

  it("the payout tag is the bare position name", () => {
    expect(roundTrip(payoutTag("cd".repeat(32)))).toEqual({ bytes: "cd".repeat(32) });
    expect(() => payoutTag("cd")).toThrow(DataError);
  });
});

describe("Settings datum", () => {
  const settings: ProtocolSettings = {
    version: 1,
    principal: terms.principal,
    minPrincipal: 1_000_000n,
    minDurationMs: 60_000,
    maxDurationMs: 600_000,
    feeFixedPpm: 1_000,
    feePerYearPpm: 5_000,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    maxValidityMs: 600_000,
    treasuryAddress: borrowerAddress,
    paused: false,
  };

  it("round-trips ProtocolSettings inside the ContractsLibrary SettingsDatum", () => {
    expect(decodeSettingsDatum(roundTrip(encodeSettingsDatum(settings)))).toEqual(settings);
    const paused = { ...settings, paused: true };
    expect(decodeSettingsDatum(roundTrip(encodeSettingsDatum(paused)))).toEqual(paused);
  });

  it("rejects a Bool that is not constructor 0 or 1", () => {
    expect(() => decodeBool(roundTrip(mConStr(5, [])))).toThrow(DataError);
  });
});
