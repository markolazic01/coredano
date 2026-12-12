// The devnet demo wallets: mnemonics derived from a namespace and a fixed label, so every
// run of one namespace has the same addresses. The default namespace gives the stage 1
// addresses (Borrower, Lender A to C); a side-by-side run uses another namespace, so it
// never spends the live demo's UTxOs (DM-WAL-02). Devnet only: anyone can derive these
// words, so they must never hold real funds.
import { createHash } from "node:crypto";

import { entropyToMnemonic } from "bip39";

import { MAIN_NAMESPACE } from "./config.js";

export type Role = "borrower" | "lender" | "buyer";

export interface DemoWallet {
  label: string;
  role: Role;
  words: string;
}

/** The people of the demo story (DEMO.md): two borrowers, three lenders, a buyer of positions. */
const PEOPLE: Omit<DemoWallet, "words">[] = [
  { label: "Borrower", role: "borrower" },
  { label: "Borrower B", role: "borrower" },
  { label: "Lender A", role: "lender" },
  { label: "Lender B", role: "lender" },
  { label: "Lender C", role: "lender" },
  { label: "Buyer", role: "buyer" },
];

/** One spec file of e2e = one set of wallets, so specs can run in parallel (no shared UTxOs). */
export const E2E_SPECS = [
  "uc1",
  "uc2",
  "uc3",
  "uc4",
  "uc5",
  "uc6",
  "uc7",
  "uc8",
  "uc9",
  "edge",
] as const;
export type E2eSpec = (typeof E2E_SPECS)[number];

export const e2eLabel = (spec: E2eSpec, who: "lender" | "borrower" | "borrower 2" | "buyer") =>
  `${spec.toUpperCase()} ${who}`;

/** 24 words from sha256(`${namespace}:${label}`). */
export function demoMnemonic(label: string, namespace: string = MAIN_NAMESPACE): string {
  const entropy = createHash("sha256").update(`${namespace}:${label}`).digest("hex");
  return entropyToMnemonic(entropy);
}

const withWords = (specs: Omit<DemoWallet, "words">[], namespace: string): DemoWallet[] =>
  specs.map((spec) => ({ ...spec, words: demoMnemonic(spec.label, namespace) }));

export const demoWallets = (namespace: string = MAIN_NAMESPACE): DemoWallet[] =>
  withWords(PEOPLE, namespace);

export function e2eWallets(namespace: string): DemoWallet[] {
  const specs: Omit<DemoWallet, "words">[] = [];
  for (const spec of E2E_SPECS) {
    specs.push({ label: e2eLabel(spec, "lender"), role: "lender" });
    specs.push({ label: e2eLabel(spec, "borrower"), role: "borrower" });
    specs.push({ label: e2eLabel(spec, "buyer"), role: "buyer" });
  }
  specs.push({ label: e2eLabel("edge", "borrower 2"), role: "borrower" });
  return withWords(specs, namespace);
}

/** Every wallet of a run: the demo people, plus the e2e sets when asked. Labels are unique. */
export function allWallets(namespace: string, withE2e: boolean): DemoWallet[] {
  return [...demoWallets(namespace), ...(withE2e ? e2eWallets(namespace) : [])];
}

export function walletByLabel(wallets: DemoWallet[], label: string): DemoWallet {
  const found = wallets.find((w) => w.label === label);
  if (found === undefined) throw new Error(`no demo wallet labelled "${label}"`);
  return found;
}

/** The `VITE_DEMO_WALLETS` value the frontend parses: `[{ label, words }]`. */
export const viteDemoWallets = (wallets: DemoWallet[]): string =>
  JSON.stringify(wallets.map(({ label, words }) => ({ label, words })));
