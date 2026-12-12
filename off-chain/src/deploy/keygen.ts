// Node-only: create the deployer mnemonic once, in off-chain/.env (gitignored).
import { appendFileSync, existsSync, readFileSync } from "node:fs";

import { MeshWallet } from "@meshsdk/core";

/** A fresh 24-word mnemonic, space-separated. */
export function newMnemonic(): string {
  const words = MeshWallet.brew(false, 256);
  if (typeof words === "string") throw new Error("expected mnemonic words");
  return words.join(" ");
}

import { SECRETS_FILE } from "./env.js";

/**
 * Writes the missing keys: the deployer's (the protocol admin), the price signer's (the price
 * record's own admin, external review 2) and the test-funds faucet's (a plain wallet that only
 * sends tUSDC and tADA). Returns the keys written; one already there is never overwritten.
 */
export function keygen(file = SECRETS_FILE): string[] {
  const written: string[] = [];
  for (const key of ["DEPLOYER_MNEMONIC", "PRICE_SIGNER_MNEMONIC", "FAUCET_MNEMONIC"]) {
    const current = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (new RegExp(`^${key}=\\S`, "m").test(current)) continue;
    const separator = current === "" || current.endsWith("\n") ? "" : "\n";
    appendFileSync(file, `${separator}${key}=${newMnemonic()}\n`, { mode: 0o600 });
    written.push(key);
  }
  return written;
}
