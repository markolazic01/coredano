// Node-only configuration (INTERFACES.md section 5).
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { BlockfrostProvider, MeshWallet, YaciProvider } from "@meshsdk/core";
import { parse } from "dotenv";

import type { Network } from "../yieldloan/types.js";

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ROOT_DIR = resolve(PACKAGE_DIR, "..");
export const SECRETS_FILE = resolve(PACKAGE_DIR, ".env");

/** Where a project id points when INDEXER_URL is blank; the backend applies the same rule. */
export const BLOCKFROST_PREPROD_URL = "https://cardano-preprod.blockfrost.io/api/v0";
export const BLOCKFROST_PREVIEW_URL = "https://cardano-preview.blockfrost.io/api/v0";

export interface Env {
  network: Network;
  indexerUrl: string;
  blockfrostProjectId: string;
  yaciAdminUrl: string;
  deployerMnemonic: string[];
  /** Admin member key that signs price propose / apply; falls back to the deployer. */
  priceSignerMnemonic: string[];
  /** The faucet wallet (FAUCET_MNEMONIC): only sends; never the deployer's or price signer's key. */
  faucetMnemonic: string[];
  /** A fixed ADA price in USD (devnet / offline), or null to fetch quotes. */
  priceFixedUsd: number | null;
  priceSources: string[];
  /** Admin members (key hashes) and threshold for deploy; empty: the deployer key, 1-of-1. */
  adminMembers: string[];
  adminThreshold: number;
}

const readEnvFile = (path: string): Record<string, string> =>
  existsSync(path) ? parse(readFileSync(path)) : {};

export const envFiles = (): Record<string, string> => ({
  ...readEnvFile(resolve(ROOT_DIR, ".env")),
  ...readEnvFile(SECRETS_FILE),
});

/** process.env wins over off-chain/.env, which wins over the root .env (`files`, injectable). */
export function loadEnv(
  source: Record<string, string | undefined> = process.env,
  files: Record<string, string> = envFiles(),
): Env {
  const merged = files;
  const get = (key: string) => (source[key] ?? merged[key] ?? "").trim();
  const network = get("CARDANO_NETWORK") || "devnet";
  if (network !== "devnet" && network !== "preprod" && network !== "preview") {
    throw new Error(`CARDANO_NETWORK must be devnet, preview or preprod, not ${network}`);
  }
  const blockfrostProjectId = get("BLOCKFROST_PROJECT_ID");
  const defaultUrl =
    network === "devnet" || !blockfrostProjectId
      ? ""
      : network === "preprod"
        ? BLOCKFROST_PREPROD_URL
        : BLOCKFROST_PREVIEW_URL;
  const words = (key: string) => get(key).split(/\s+/).filter(Boolean);
  const deployerMnemonic = words("DEPLOYER_MNEMONIC");
  const signer = words("PRICE_SIGNER_MNEMONIC");
  const fixed = Number(get("PRICE_FIXED_USD"));
  const sources = get("PRICE_SOURCES") || "coingecko,binance,kraken";
  return {
    network,
    indexerUrl: get("INDEXER_URL") || defaultUrl,
    blockfrostProjectId,
    yaciAdminUrl: get("YACI_ADMIN_URL"),
    deployerMnemonic,
    priceSignerMnemonic: signer,
    faucetMnemonic: words("FAUCET_MNEMONIC"),
    priceFixedUsd: get("PRICE_FIXED_USD") !== "" && fixed > 0 ? fixed : null,
    priceSources: sources
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
    adminMembers: get("ADMIN_MEMBERS")
      .split(/[\s,]+/)
      .filter(Boolean),
    adminThreshold: Number(get("ADMIN_THRESHOLD") || "1"),
  };
}

export type ChainProvider = YaciProvider | BlockfrostProvider;

export function createProvider(env: Env): ChainProvider {
  if (env.network === "devnet") {
    if (!env.indexerUrl) throw new Error("INDEXER_URL is blank: start the devnet first");
    return new YaciProvider(env.indexerUrl, env.yaciAdminUrl || undefined);
  }
  if (!env.indexerUrl) throw new Error("set INDEXER_URL or BLOCKFROST_PROJECT_ID");
  const provider = new BlockfrostProvider(env.indexerUrl);
  if (env.blockfrostProjectId) withProjectId(provider, env.blockfrostProjectId);
  return provider;
}

type ReadsTx = Pick<ChainProvider, "fetchUTxOs">;
type ReadTx = ReadsTx["fetchUTxOs"];

const singleReads = new WeakMap<object, ReadTx>();

/** A read the provider may answer differently a moment later: not found, rate limit, server error. */
const isTransient = (error: unknown): boolean =>
  /status\\*":(404|429|5\d\d)\b/.test(typeof error === "string" ? error : JSON.stringify(error));

/** Hosted Blockfrost may answer "not found" for a just-confirmed tx: retry tx-output reads in place. */
export function withReadRetry<P extends ReadsTx>(
  provider: P,
  tries = 36,
  pauseMs = 5_000,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): P {
  if (singleReads.has(provider)) return provider;
  const target: ReadsTx = provider;
  const once = target.fetchUTxOs.bind(provider);
  singleReads.set(provider, once);
  target.fetchUTxOs = async (hash, index) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await once(hash, index);
      } catch (error) {
        if (attempt >= tries || !isTransient(error)) throw error;
        await sleep(pauseMs);
      }
    }
  };
  return provider;
}

/** One read of a transaction's outputs, never retried: for a loop that polls on its own. */
export function readTxOnce(provider: ReadsTx, txHash: string): ReturnType<ReadTx> {
  const once = singleReads.get(provider);
  return once === undefined ? provider.fetchUTxOs(txHash) : once(txHash);
}

/** Mesh's BlockfrostProvider takes a URL or a key, never both; send the key as a header (Mesh 2.0.1). */
function withProjectId(provider: BlockfrostProvider, projectId: string): void {
  const transport = (
    provider as unknown as { _axiosInstance: { defaults: { headers: Record<string, unknown> } } }
  )._axiosInstance;
  transport.defaults.headers.project_id = projectId;
}

/** Shares the provider: UTxO reads cached 10 s, a submit through it clears the cache (MeshJS 2.0.1). */
export async function walletFrom(words: string[], provider: ChainProvider): Promise<MeshWallet> {
  if (words.length === 0) throw new Error("no mnemonic: run `just -f off-chain/Justfile keygen`");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return wallet;
}
