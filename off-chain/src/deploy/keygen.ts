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

/** Returns false when a mnemonic is already there; it is never overwritten. */
export function keygen(file = SECRETS_FILE): boolean {
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^DEPLOYER_MNEMONIC=\S/m.test(current)) return false;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  appendFileSync(file, `${separator}DEPLOYER_MNEMONIC=${newMnemonic()}\n`, {
    mode: 0o600,
  });
  return true;
}
