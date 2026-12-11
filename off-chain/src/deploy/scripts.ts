// Node-only: compiled scripts. The YieldLoan validator comes from the root
// blueprint; Settings and the test-only stand-in from settings/plutus.json.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  applyParamsToScript,
  mConStr0,
  resolveScriptHash,
  stringToHex,
  type Data,
  type PlutusScript,
} from "@meshsdk/core";

import type { UtxoRef } from "../yieldloan/types.js";
import { PACKAGE_DIR, ROOT_DIR } from "./env.js";

interface Blueprint {
  validators: { title: string; compiledCode: string }[];
}

export const SETTINGS_TOKEN_NAME = stringToHex("YieldLoanSettings");

/** Which code the deployment's reference script holds. `always-succeeds` is for tests only. */
export type YieldLoanCode = "blueprint" | "always-succeeds";

function compiledCode(path: string, title: string): string {
  if (!existsSync(path)) throw new Error(`${path} is missing: build the on-chain component`);
  const blueprint = JSON.parse(readFileSync(path, "utf8")) as Blueprint;
  const validator = blueprint.validators.find((v) => v.title === title);
  if (validator === undefined) throw new Error(`${path} has no validator ${title}`);
  return validator.compiledCode;
}

export interface AppliedScript {
  script: PlutusScript;
  hash: string;
}

function applied(code: string, params: Data[]): AppliedScript {
  const script: PlutusScript = { code: applyParamsToScript(code, params), version: "V3" };
  return { script, hash: resolveScriptHash(script.code, "V3") };
}

/** The Settings instance: one-shot on `seed`, governed by the deployer key. */
export function settingsScript(seed: UtxoRef, adminKeyHash: string, applyDelayMs: number) {
  const code = compiledCode(
    resolve(PACKAGE_DIR, "settings", "plutus.json"),
    "settings.settings.mint",
  );
  return applied(code, [
    mConStr0([seed.txHash, BigInt(seed.outputIndex)]),
    mConStr0([adminKeyHash]),
    SETTINGS_TOKEN_NAME,
    BigInt(applyDelayMs),
  ]);
}

/** The YieldLoan validator, parameterised by the Settings NFT. */
export function yieldloanScript(settingsPolicy: string, code: YieldLoanCode): AppliedScript {
  const source =
    code === "blueprint"
      ? compiledCode(resolve(ROOT_DIR, "blueprint", "plutus.json"), "yieldloan.yieldloan.spend")
      : compiledCode(
          resolve(PACKAGE_DIR, "settings", "plutus.json"),
          "always_succeeds.always_succeeds.spend",
        );
  return applied(source, [settingsPolicy, SETTINGS_TOKEN_NAME]);
}
