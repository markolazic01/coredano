import { createHash, pbkdf2Sync as nodePbkdf2 } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pbkdf2Sync, randomBytes, randomFillSync } from "./crypto";

describe("browser crypto shim", () => {
  it("derives the same PBKDF2 key as Node (the wallet root key)", () => {
    const entropy = createHash("sha256").update("demo").digest();
    expect(pbkdf2Sync("", entropy, 4096, 96, "sha512").toString("hex")).toBe(
      nodePbkdf2("", entropy, 4096, 96, "sha512").toString("hex"),
    );
  });

  it("refuses a digest it does not know", () => {
    expect(() => pbkdf2Sync("", "salt", 1, 32, "md5")).toThrow("md5");
  });

  it("fills large buffers with random bytes", () => {
    const big = randomFillSync(new Uint8Array(100_000));
    expect(big.some((b) => b !== 0)).toBe(true);
    expect(randomBytes(16)).toHaveLength(16);
  });
});
