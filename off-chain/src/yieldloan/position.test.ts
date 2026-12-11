import { describe, expect, it } from "vitest";

import { bech32Address } from "./data.js";
import { encodeActiveDatum, encodeOfferDatum, encodeSettingsDatum } from "./datum.js";
import { decodePosition, decodeSettings } from "./position.js";
import { settings } from "./test/chain.js";
import {
  borrowerAddress,
  deployment,
  hash32,
  lenderStakeKey,
  principalUnit,
  routerScript,
  scriptHash,
  terms,
  utxo,
} from "./test/fixtures.js";

const name = hash32("4e");
const nft = scriptHash + name;
const ref = { txHash: hash32("f1"), outputIndex: 1 };
const offerDatum = encodeOfferDatum(terms, 1_000);
const offerValue = { lovelace: 2_000_000n, [nft]: 1n, [principalUnit]: terms.principalAmount };
const activeAddress = bech32Address({ type: "script", hash: scriptHash }, lenderStakeKey);
const activeDatum = encodeActiveDatum({
  terms,
  borrowerAddress,
  reserveLovelace: 2_000_000n,
  repayFrom: 100,
  defaultFrom: 200,
});
const activeValue = { lovelace: terms.collateralLovelace + 2_000_000n, [nft]: 1n };

describe("decodePosition", () => {
  it("decodes an offer", () => {
    const position = decodePosition(
      utxo(ref, deployment.yieldloan.address, offerValue, offerDatum),
      deployment,
    );
    expect(position).toEqual({ kind: "offer", name, utxo: ref, terms, expiresAt: 1_000 });
  });

  it("decodes an active loan", () => {
    const position = decodePosition(utxo(ref, activeAddress, activeValue, activeDatum), deployment);
    expect(position).toEqual({
      kind: "active",
      name,
      utxo: ref,
      terms,
      borrowerAddress,
      reserveLovelace: 2_000_000n,
      repayFrom: 100,
      defaultFrom: 200,
    });
  });

  it.each([
    ["another payment credential", borrowerAddress, offerValue, offerDatum],
    ["no NFT", deployment.yieldloan.address, { ...offerValue, [nft]: 0n }, offerDatum],
    [
      "two NFTs",
      deployment.yieldloan.address,
      { ...offerValue, [scriptHash + hash32("01")]: 1n },
      offerDatum,
    ],
    [
      "an NFT quantity of 2",
      deployment.yieldloan.address,
      { ...offerValue, [nft]: 2n },
      offerDatum,
    ],
    [
      "an offer missing principal",
      deployment.yieldloan.address,
      { ...offerValue, [principalUnit]: 1n },
      offerDatum,
    ],
    ["a malformed datum", deployment.yieldloan.address, offerValue, 42n],
    ["no datum", deployment.yieldloan.address, offerValue, undefined],
    [
      "an active loan with another stake credential",
      bech32Address({ type: "script", hash: scriptHash }, routerScript),
      activeValue,
      activeDatum,
    ],
    [
      "an active loan with no stake credential",
      deployment.yieldloan.address,
      activeValue,
      activeDatum,
    ],
    [
      "an active loan short of collateral",
      activeAddress,
      { ...activeValue, lovelace: 1n },
      activeDatum,
    ],
  ])("returns null for %s", (_case, address, value, datum) => {
    const amounts = Object.fromEntries(Object.entries(value).filter(([, q]) => q > 0n));
    expect(decodePosition(utxo(ref, address, amounts, datum), deployment)).toBeNull();
  });
});

describe("decodeSettings (LC-15)", () => {
  const unit = deployment.settings.policyId + deployment.settings.tokenName;
  const settingsAddress = bech32Address(
    { type: "script", hash: deployment.settings.policyId },
    null,
  );
  const sref = { txHash: hash32("e2"), outputIndex: 0 };
  const paused = { ...settings, paused: true };

  it("reads the Settings datum, paused included", () => {
    const u = utxo(
      sref,
      settingsAddress,
      { lovelace: 2_000_000n, [unit]: 1n },
      encodeSettingsDatum(paused),
    );
    expect(decodeSettings(u, deployment)).toEqual(paused);
  });

  it.each([
    ["no Settings NFT", settingsAddress, { lovelace: 2_000_000n }, encodeSettingsDatum(settings)],
    [
      "another address",
      borrowerAddress,
      { lovelace: 2_000_000n, [unit]: 1n },
      encodeSettingsDatum(settings),
    ],
    ["a position datum", settingsAddress, { lovelace: 2_000_000n, [unit]: 1n }, offerDatum],
    ["no datum", settingsAddress, { lovelace: 2_000_000n, [unit]: 1n }, undefined],
  ])("is null for %s", (_label, address, value, datum) => {
    expect(decodeSettings(utxo(sref, address, value, datum), deployment)).toBeNull();
  });
});
