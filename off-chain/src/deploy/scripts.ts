// Node-only: the blueprint. `blueprint/plutus.json` at the repo root by
// default; `YIELDLOAN_BLUEPRINT` points elsewhere (another build of the
// validators, e.g. a permissive one to test transaction shapes on a devnet).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { stringToHex } from "@meshsdk/core";

import { TITLES } from "../yieldloan/scripts.js";
import type { Blueprint } from "../yieldloan/types.js";
import { ROOT_DIR } from "./env.js";

export const SETTINGS_TOKEN_NAME = stringToHex("YieldLoanSettings");
export const PRICE_TOKEN_NAME = stringToHex("YieldLoanPrice");

export function blueprintPath(source: Record<string, string | undefined> = process.env): string {
  const override = source.YIELDLOAN_BLUEPRINT?.trim();
  return override ? resolve(override) : resolve(ROOT_DIR, "blueprint", "plutus.json");
}

/** The blueprint with every v1 validator; a clear error when it is missing or incomplete. */
export function loadBlueprint(path = blueprintPath()): Blueprint {
  if (!existsSync(path)) throw new Error(`${path} is missing: build the on-chain component`);
  const blueprint = JSON.parse(readFileSync(path, "utf8")) as Blueprint;
  for (const title of Object.values(TITLES)) {
    if (!blueprint.validators.some((v) => v.title === title)) {
      throw new Error(`${path} has no validator ${title}`);
    }
  }
  return blueprint;
}
