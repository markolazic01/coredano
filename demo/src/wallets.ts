// The devnet demo wallets (INTERFACES.md section 5): mnemonics derived from a
// fixed label, so every `just demo` run has the same addresses. Devnet only:
// anyone can derive these words, so they must never hold real funds.
import { createHash } from "node:crypto";

import { entropyToMnemonic } from "bip39";

export type Role = "borrower" | "lender";

export interface DemoWallet {
  label: string;
  role: Role;
  /** Loan size of this lender's offers, in percent of the collateral's value. */
  loanSizePct?: number;
  words: string;
}

const SPECS: Omit<DemoWallet, "words">[] = [
  { label: "Borrower", role: "borrower" },
  { label: "Lender A", role: "lender", loanSizePct: 30 },
  { label: "Lender B", role: "lender", loanSizePct: 40 },
  { label: "Lender C", role: "lender", loanSizePct: 50 },
];

/** 24 words from sha256("yieldloan-demo:" + label). */
export function demoMnemonic(label: string): string {
  const entropy = createHash("sha256").update(`yieldloan-demo:${label}`).digest("hex");
  return entropyToMnemonic(entropy);
}

export const demoWallets = (): DemoWallet[] =>
  SPECS.map((spec) => ({ ...spec, words: demoMnemonic(spec.label) }));

/** The `VITE_DEMO_WALLETS` value the frontend parses: `[{ label, words }]`. */
export const viteDemoWallets = (wallets: DemoWallet[]): string =>
  JSON.stringify(wallets.map(({ label, words }) => ({ label, words })));
