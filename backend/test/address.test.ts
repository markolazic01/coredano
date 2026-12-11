import { describe, expect, it } from "vitest";
import {
  parseAddress,
  scriptAddress,
  scriptCredential,
  stakeAddress,
} from "../src/cardano/address.js";
import { bech32 } from "@scure/base";
import { baseAddress, h } from "./fakes.js";

const encode = (hex: string, prefix = "addr_test") =>
  bech32.encode(prefix, bech32.toWords(Buffer.from(hex, "hex")), 200);

describe("parseAddress", () => {
  it("reads both credentials of a base address", () => {
    expect(parseAddress(baseAddress("11", "12"))).toEqual({
      payment: { type: "key", hash: h("11", 28) },
      stake: { type: "key", hash: h("12", 28) },
      testnet: true,
    });
  });

  it("reads a script payment with a script stake (header type 3)", () => {
    const parsed = parseAddress(encode(`30${h("33", 28)}${h("34", 28)}`));
    expect(parsed?.payment).toEqual({ type: "script", hash: h("33", 28) });
    expect(parsed?.stake).toEqual({ type: "script", hash: h("34", 28) });
  });

  it("reads an enterprise script address without a stake part", () => {
    expect(parseAddress(encode(`70${h("44", 28)}`))).toEqual({
      payment: { type: "script", hash: h("44", 28) },
      stake: null,
      testnet: true,
    });
  });

  it("round-trips a stake address", () => {
    const addr = stakeAddress({ type: "script", hash: h("55", 28) });
    expect(addr.startsWith("stake_test1")).toBe(true);
    expect(parseAddress(addr)).toEqual({
      payment: null,
      stake: { type: "script", hash: h("55", 28) },
      testnet: true,
    });
    expect(parseAddress(stakeAddress({ type: "key", hash: h("56", 28) }))?.stake?.type).toBe("key");
  });

  it("rejects garbage, a bad checksum, short payloads and unknown headers", () => {
    expect(parseAddress("not an address")).toBeNull();
    expect(parseAddress(baseAddress("11", "12").slice(0, -1) + "q")).toBeNull();
    expect(parseAddress(encode("00ab"))).toBeNull();
    expect(parseAddress(encode(`00${h("11", 28)}`))).toBeNull();
    expect(parseAddress(encode(`e0${h("11", 28)}${h("12", 28)}`))).toBeNull();
    expect(parseAddress(encode(`80${h("11", 28)}`))).toBeNull();
  });

  it("encodes a script credential for Blockfrost", () => {
    expect(scriptCredential(h("5c", 28)).startsWith("script1")).toBe(true);
  });
});

describe("scriptAddress", () => {
  it("encodes the enterprise script address the deploy step writes", () => {
    const hash = "f28d16d29746c8a58b051934ee0291319cd3e25d65103adb62ac7386";
    expect(scriptAddress(hash, null)).toBe(
      "addr_test1wreg69kjjarv3fvtq5vnfmszjycee5lzt4j3qwkmv2k88psq083uj",
    );
  });

  it("puts the lender's stake credential in a loan's base address", () => {
    for (const type of ["key", "script"] as const) {
      const stake = { type, hash: h("5a", 28) };
      expect(parseAddress(scriptAddress(h("33", 28), stake))).toEqual({
        payment: { type: "script", hash: h("33", 28) },
        stake,
        testnet: true,
      });
    }
  });
});
