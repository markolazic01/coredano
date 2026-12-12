// Node-only: compiled scripts. The YieldLoan and Settings validators both come
// from the root blueprint, which the on-chain build writes.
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
import { ROOT_DIR } from "./env.js";

interface Blueprint {
  validators: { title: string; compiledCode: string }[];
}

export const SETTINGS_TOKEN_NAME = stringToHex("YieldLoanSettings");

const BLUEPRINT = resolve(ROOT_DIR, "blueprint", "plutus.json");

function compiledCode(title: string): string {
  const path = BLUEPRINT;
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
  const code = compiledCode("settings.settings.mint");
  return applied(code, [
    mConStr0([seed.txHash, BigInt(seed.outputIndex)]),
    mConStr0([adminKeyHash]),
    SETTINGS_TOKEN_NAME,
    BigInt(applyDelayMs),
  ]);
}

/** The YieldLoan validator, parameterised by the Settings NFT. */
export function yieldloanScript(settingsPolicy: string): AppliedScript {
  return applied(compiledCode("yieldloan.yieldloan.spend"), [settingsPolicy, SETTINGS_TOKEN_NAME]);
}
