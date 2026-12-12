import { blake2b } from "@noble/hashes/blake2";
import { describe, expect, it } from "vitest";
import { skipItem, txHashOf } from "./txHash";

const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (h: string) =>
  Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

describe("txHashOf (TX-4: a hash to check even when submit fails)", () => {
  it("hashes the body's bytes: blake2b-256", () => {
    // body = map {0: [], 2: 170000}
    const body = "a2008002" + "1a00029810";
    const tx = `84${body}a0f5f6`;
    expect(txHashOf(tx)).toBe(hex(blake2b(bytes(body), { dkLen: 32 })));
  });

  it("handles definite and indefinite items inside the body", () => {
    // body = {0: [_ h'01', "a"], 1: tag 24 bytes(2) 'ab'}
    const body = "a2009f41016161ff01d8184261" + "62";
    expect(txHashOf(`84${body}a0f5f6`)).toBe(
      hex(blake2b(bytes(body), { dkLen: 32 })),
    );
  });

  it("is null for anything that is not a CBOR array", () => {
    expect(txHashOf("")).toBeNull();
    expect(txHashOf("zz")).toBeNull();
    expect(txHashOf("a0")).toBeNull();
    expect(txHashOf("84a2")).toBeNull();
    expect(txHashOf("abc")).toBeNull();
  });

  it("skipItem walks integers, floats and byte strings of every length", () => {
    expect(skipItem(bytes("17"), 0)).toBe(1);
    expect(skipItem(bytes("1818"), 0)).toBe(2);
    expect(skipItem(bytes("190100"), 0)).toBe(3);
    expect(skipItem(bytes("1a00000001"), 0)).toBe(5);
    expect(skipItem(bytes("1b0000000000000001"), 0)).toBe(9);
    expect(skipItem(bytes("fb3ff0000000000000"), 0)).toBe(9);
    expect(skipItem(bytes("5f4101ff"), 0)).toBe(4);
    expect(skipItem(bytes("bf0102ff"), 0)).toBe(4);
    expect(() => skipItem(bytes("1c"), 0)).toThrow();
    expect(() => skipItem(bytes("1f"), 0)).toThrow();
    expect(() => skipItem(bytes("43"), 0)).toThrow();
  });
});
