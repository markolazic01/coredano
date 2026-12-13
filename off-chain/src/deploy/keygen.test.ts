import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { keygen } from "./keygen.js";

const fresh = () => join(mkdtempSync(join(tmpdir(), "keygen-")), ".env");
const value = (text: string, key: string) => new RegExp(`^${key}=(.+)$`, "m").exec(text)?.[1];

describe("SM-PR05 keygen (review 2: the price record has its own admin key)", () => {
  it("writes a deployer key, a price signer key and a faucet key, all different", () => {
    const file = fresh();
    expect(keygen(file)).toEqual(["DEPLOYER_MNEMONIC", "PRICE_SIGNER_MNEMONIC", "FAUCET_MNEMONIC"]);
    const text = readFileSync(file, "utf8");
    const deployer = value(text, "DEPLOYER_MNEMONIC");
    const signer = value(text, "PRICE_SIGNER_MNEMONIC");
    expect(deployer?.split(" ")).toHaveLength(24);
    expect(signer?.split(" ")).toHaveLength(24);
    expect(signer).not.toBe(deployer);
    const faucet = value(text, "FAUCET_MNEMONIC");
    expect(faucet?.split(" ")).toHaveLength(24);
    expect(new Set([deployer, signer, faucet]).size).toBe(3);
  });

  it("adds only the missing keys and never overwrites a key", () => {
    const file = fresh();
    writeFileSync(file, "DEPLOYER_MNEMONIC=a b c");
    expect(keygen(file)).toEqual(["PRICE_SIGNER_MNEMONIC", "FAUCET_MNEMONIC"]);
    const text = readFileSync(file, "utf8");
    expect(value(text, "DEPLOYER_MNEMONIC")).toBe("a b c");
    expect(keygen(file)).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(text);
  });
});
