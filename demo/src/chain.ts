// Devnet plumbing for the demo and the e2e fixtures: provider, wallets, top-ups, signing.
// Only the running devnet's APIs are used (INTERFACES.md section 8); nothing here starts,
// stops or resets a devnet. Pure helpers are tested in chain.test.ts (ids DM-CHN-*).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { MeshWallet, YaciProvider, type UTxO } from "@meshsdk/core";

import { ROOT, type DemoConfig } from "./config.js";
import type { BuiltTx, WalletInput } from "./sdk.js";

export const ADA = 1_000_000n;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const lovelaceOf = (u: UTxO): bigint =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
export const unitOf = (u: UTxO, unit: string): bigint =>
  BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");
const pureAda = (u: UTxO) => u.output.amount.every((a) => a.unit === "lovelace");

/** Script collateral: the smallest pure-ADA UTxO of 5 to 100 ADA (DM-CHN-01). */
export function pickCollateral(utxos: readonly UTxO[]): UTxO | null {
  const fit = utxos.filter(
    (u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA && lovelaceOf(u) <= 100n * ADA,
  );
  fit.sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : lovelaceOf(a) > lovelaceOf(b) ? 1 : 0));
  return fit[0] ?? null;
}

/** `KEY=value` lines of a dotenv file; quotes stripped, comments and blanks ignored (DM-CHN-02). */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m === null) continue;
    const [, key = "", raw = ""] = m;
    out[key] = raw.replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

/**
 * The price admin's member key that signs price updates: PRICE_SIGNER_MNEMONIC only. It is never
 * the deployer's key, which is the protocol admin (external review 2).
 */
export function signerWords(
  env: Readonly<Record<string, string | undefined>> = process.env,
  file = resolve(ROOT, "off-chain", ".env"),
): string[] {
  const fromFile = existsSync(file) ? parseDotenv(readFileSync(file, "utf8")) : {};
  const words = env.PRICE_SIGNER_MNEMONIC ?? fromFile.PRICE_SIGNER_MNEMONIC;
  if (words === undefined || words.trim().split(/\s+/).length < 12) {
    throw new Error(
      "no admin signer: set PRICE_SIGNER_MNEMONIC (`just -f off-chain/Justfile keygen`) and deploy first",
    );
  }
  return words.trim().split(/\s+/);
}

export const devnetProvider = (c: Pick<DemoConfig, "chainUrl" | "adminUrl">): YaciProvider =>
  new YaciProvider(`${c.chainUrl}/`, `${c.adminUrl}/`);

export async function openWallet(words: string, provider: YaciProvider): Promise<MeshWallet> {
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: words.split(" ") },
  });
  await wallet.init();
  return wallet;
}

export async function walletInput(
  wallet: MeshWallet,
  provider: YaciProvider,
): Promise<WalletInput> {
  const walletAddress = await wallet.getChangeAddress();
  const walletUtxos = await provider.fetchAddressUTxOs(walletAddress);
  const collateralUtxo = pickCollateral(walletUtxos);
  if (collateralUtxo === null)
    throw new Error(`${walletAddress} has no 5 to 100 ADA pure-ADA UTxO for collateral`);
  return { walletAddress, walletUtxos, collateralUtxo };
}

/** Partial-signs (scripts and other witnesses stay), submits, waits for the chain. */
export async function signSubmit(
  wallet: MeshWallet,
  provider: YaciProvider,
  built: BuiltTx,
): Promise<string> {
  const signed = await wallet.signTx(built.cbor, true);
  const hash = await provider.submitTx(signed);
  await waitForTx(provider, hash);
  return hash;
}

export async function waitForTx(
  provider: YaciProvider,
  hash: string,
  timeoutMs = 120_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await provider.fetchUTxOs(hash).catch(() => [])).length > 0) return;
    await sleep(1_000);
  }
  throw new Error(`transaction ${hash} was not confirmed in ${String(timeoutMs / 1000)} s`);
}

/**
 * Yaci's admin top-up (http://localhost:10000): new ADA for a demo wallet. Top-ups sent at the
 * same time spend the same faucet UTxO, so a 5xx is retried a few times before it fails.
 */
export async function topup(
  adminUrl: string,
  address: string,
  ada: bigint,
  opts: { tries?: number; wait?: (ms: number) => Promise<void>; post?: typeof fetch } = {},
): Promise<void> {
  const { tries = 4, wait = sleep, post = fetch } = opts;
  for (let attempt = 1; ; attempt++) {
    const res = await post(`${adminUrl}/local-cluster/api/addresses/topup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, adaAmount: Number(ada) }),
    });
    if (res.ok) return;
    if (res.status < 500 || attempt >= tries)
      throw new Error(`top-up of ${address} answered ${String(res.status)}`);
    await wait(1_000 * attempt);
  }
}

/**
 * The price signer is the deployer, whose ADA sits in one large UTxO, so it has no 5 to 100 ADA
 * collateral. Tops it up with 20 ADA on the devnet and waits for it (DM-CHN-05).
 */
export async function ensureCollateral(
  provider: Pick<YaciProvider, "fetchAddressUTxOs" | "addressTopup">,
  address: string,
  timeoutMs = 60_000,
  everyMs = 2_000,
): Promise<void> {
  if (pickCollateral(await provider.fetchAddressUTxOs(address)) !== null) return;
  await provider.addressTopup(address, "20");
  const got = await until(
    () => provider.fetchAddressUTxOs(address),
    (u) => pickCollateral(u) !== null,
    timeoutMs,
    everyMs,
  );
  if (pickCollateral(got) === null) {
    throw new Error(`${address} has no collateral UTxO even after a devnet top-up`);
  }
}

/**
 * Runs `attempt`, and when the SDK refuses with `too-early` and a `retryAt` (a price proposal
 * not yet applicable), waits until then and tries again, at most `tries` times (DM-CHN-06).
 */
export async function whenDue<T>(
  attempt: () => Promise<T>,
  opts: {
    tries?: number;
    maxWaitMs?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<T> {
  const { tries = 3, maxWaitMs = 300_000, now = Date.now, wait = sleep } = opts;
  for (let i = 1; ; i++) {
    try {
      return await attempt();
    } catch (err) {
      const e = err as { code?: unknown; retryAt?: unknown };
      if (i >= tries || e.code !== "too-early" || typeof e.retryAt !== "number") throw err;
      await wait(Math.min(maxWaitMs, Math.max(0, e.retryAt - now()) + 1_000));
    }
  }
}

/** Polls until `ok` holds or the deadline passes; returns the last value. */
export async function until<T>(
  read: () => Promise<T>,
  ok: (v: T) => boolean,
  timeoutMs: number,
  everyMs = 2_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await read();
    if (ok(v) || Date.now() > deadline) return v;
    await sleep(everyMs);
  }
}
