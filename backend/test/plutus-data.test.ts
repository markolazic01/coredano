// The backend's own Plutus Data reader (price record and treasury tag) against CBOR vectors.
import { describe, expect, it } from "vitest";
import {
  DataError,
  asBytes,
  asConstr,
  asInt,
  asOption,
  decodePlutusData,
} from "../src/cardano/plutus-data.js";
import { bytes, constr, defList, int, list, none, some } from "./cbor.js";
import { h } from "./fakes.js";

describe("decodePlutusData", () => {
  it.each([
    ["0", int(0), { int: 0n }],
    ["23", int(23), { int: 23n }],
    ["24", int(24), { int: 24n }],
    ["a 2-byte int", int(1000), { int: 1000n }],
    ["a 4-byte int", int(2 ** 31), { int: 2n ** 31n }],
    ["an 8-byte int", int(2n ** 60n), { int: 2n ** 60n }],
    ["a negative int", int(-5), { int: -5n }],
    ["a bignum", int(2n ** 70n), { int: 2n ** 70n }],
    ["a negative bignum", "c349010000000000000000", { int: -1n - 2n ** 64n }],
    ["bytes", bytes(h("ab", 28)), { bytes: h("ab", 28) }],
    ["empty bytes", bytes(""), { bytes: "" }],
    ["indefinite bytes", `5f${bytes("abcd")}${bytes("ef")}ff`, { bytes: "abcdef" }],
    ["a definite list", defList(int(1), int(2)), { list: [{ int: 1n }, { int: 2n }] }],
    ["an indefinite list", list(int(1)), { list: [{ int: 1n }] }],
    ["constructor 0", constr(0, int(1)), { constr: 0, fields: [{ int: 1n }] }],
    ["constructor 6, no fields", constr(6), { constr: 6, fields: [] }],
    ["constructor 7 (tag 1280)", constr(7, int(1)), { constr: 7, fields: [{ int: 1n }] }],
    [
      "constructor via tag 102",
      `d866${defList(int(200), defList(int(1)))}`,
      { constr: 200, fields: [{ int: 1n }] },
    ],
    ["a map", `a1${int(1)}${bytes("aa")}`, { map: [{ k: { int: 1n }, v: { bytes: "aa" } }] }],
    ["an indefinite map", `bf${int(1)}${int(2)}ff`, { map: [{ k: { int: 1n }, v: { int: 2n } }] }],
  ])("reads %s", (_label, cbor, expected) => {
    expect(decodePlutusData(cbor)).toEqual(expected);
  });

  it.each([
    ["not hex", "zz"],
    ["odd hex", "abc"],
    ["empty", ""],
    ["a truncated item", "5820aa"],
    ["trailing bytes", `${int(1)}00`],
    ["a float", "f93c00"],
    ["text", "6161"],
    ["an unknown tag", "d90100" + int(1)],
    ["constructor fields that are not a list", "d87901"],
    ["a bad tag 102", `d866${int(1)}`],
    ["indefinite integer", "1f"],
    ["a reserved argument", "1c"],
    ["a bad chunk in indefinite bytes", `5f${int(1)}ff`],
  ])("refuses %s", (_label, cbor) => {
    expect(() => decodePlutusData(cbor)).toThrow(DataError);
  });

  it("refuses data nested deeper than it will follow", () => {
    expect(() => decodePlutusData("81".repeat(80) + "00")).toThrow(/too deep/);
  });
});

describe("accessors", () => {
  it("check the shape and throw DataError otherwise", () => {
    const d = decodePlutusData(constr(0, int(1), bytes("aa")));
    expect(asConstr(d, 0, 2)).toHaveLength(2);
    expect(() => asConstr(d, 1, 2)).toThrow(DataError);
    expect(() => asConstr(d, 0, 3)).toThrow(DataError);
    expect(() => asConstr({ int: 1n }, 0, 0)).toThrow(DataError);
    expect(asInt({ int: 5n })).toBe(5n);
    expect(() => asInt({ bytes: "" })).toThrow(DataError);
    expect(asBytes({ bytes: "aa" })).toBe("aa");
    expect(() => asBytes({ int: 1n })).toThrow(DataError);
  });

  it("read an Option: Some = constructor 0 [x], None = constructor 1 []", () => {
    expect(asOption(decodePlutusData(some(int(3))))).toEqual({ int: 3n });
    expect(asOption(decodePlutusData(none()))).toBeNull();
    expect(() => asOption(decodePlutusData(constr(0)))).toThrow(DataError);
    expect(() => asOption({ int: 1n })).toThrow(DataError);
  });
});
