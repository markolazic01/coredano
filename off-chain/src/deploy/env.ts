// Node-only: configuration from the root .env (connections) and off-chain/.env
// (the deployer mnemonic, gitignored). INTERFACES.md section 5.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { BlockfrostProvider, MeshWallet, YaciProvider } from "@meshsdk/core";
import { parse } from "dotenv";

import type { Network } from "../yieldloan/types.js";

/** off-chain/ */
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
  /**
   * The test-funds faucet wallet (FAUCET_MNEMONIC): holds tUSDC (pre-funded by the deployer) and
   * tADA, and only sends. Never the deployer's or the price signer's key.
   */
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

/** The root .env overlaid with off-chain/.env (the deployer key wins there). */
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
    // Never the deployer's key (external review 2): the price key can only publish prices.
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

/** The un-retried read of every provider `withReadRetry` wrapped. */
const singleReads = new WeakMap<object, ReadTx>();

/** A read the provider may answer differently a moment later: not found, rate limit, server error. */
const isTransient = (error: unknown): boolean =>
  /status\\*":(404|429|5\d\d)\b/.test(typeof error === "string" ? error : JSON.stringify(error));

/**
 * A hosted Blockfrost-compatible provider answers from several caches: a transaction one read
 * confirmed can be "not found" on the next for some seconds, which stopped a testnet deploy
 * between two of its own transactions. Reads of a transaction's outputs are retried in place (the
 * wallet and the builder must keep sharing one provider object); any other error is thrown at once.
 */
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

/**
 * Mesh's BlockfrostProvider takes a URL or a key, never both; a plain Blockfrost URL needs the
 * key as a header, as the backend sends it. Mesh 2.0.1 keeps its axios instance private.
 */
function withProjectId(provider: BlockfrostProvider, projectId: string): void {
  const transport = (
    provider as unknown as { _axiosInstance: { defaults: { headers: Record<string, unknown> } } }
  )._axiosInstance;
  transport.defaults.headers.project_id = projectId;
}

/**
 * A mnemonic wallet sharing the provider object: its UTxO reads are cached
 * for 10 s, and a submit through that provider clears the cache (MeshJS 2.0.1).
 */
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
