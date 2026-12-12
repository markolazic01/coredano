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

/** Where a preprod project id points when INDEXER_URL is blank; the backend applies the same rule. */
export const BLOCKFROST_PREPROD_URL = "https://cardano-preprod.blockfrost.io/api/v0";

export interface Env {
  network: Network;
  indexerUrl: string;
  blockfrostProjectId: string;
  yaciAdminUrl: string;
  deployerMnemonic: string[];
}

const readEnvFile = (path: string): Record<string, string> =>
  existsSync(path) ? parse(readFileSync(path)) : {};

/** process.env wins over off-chain/.env, which wins over the root .env. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const merged = { ...readEnvFile(resolve(ROOT_DIR, ".env")), ...readEnvFile(SECRETS_FILE) };
  const get = (key: string) => (source[key] ?? merged[key] ?? "").trim();
  const network = get("CARDANO_NETWORK") || "devnet";
  if (network !== "devnet" && network !== "preprod") {
    throw new Error(`CARDANO_NETWORK must be devnet or preprod, not ${network}`);
  }
  const blockfrostProjectId = get("BLOCKFROST_PROJECT_ID");
  const defaultUrl = network === "preprod" && blockfrostProjectId ? BLOCKFROST_PREPROD_URL : "";
  return {
    network,
    indexerUrl: get("INDEXER_URL") || defaultUrl,
    blockfrostProjectId,
    yaciAdminUrl: get("YACI_ADMIN_URL"),
    deployerMnemonic: get("DEPLOYER_MNEMONIC").split(/\s+/).filter(Boolean),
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
