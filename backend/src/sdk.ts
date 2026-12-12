import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Credential } from "./cardano/address.js";
import type { ChainUtxo, UtxoRef } from "./chain/types.js";
import type { Deployment } from "./deployment.js";
import type { Logger } from "./logger.js";
import type { DecodeSettings } from "./settings-watch.js";

/** INTERFACES.md section 3: the SDK shapes the backend consumes. */
export interface LoanTerms {
  lenderAddress: string;
  lenderStake: Credential;
  principal: { policyId: string; assetName: string };
  principalAmount: bigint;
  repayAmount: bigint;
  collateralLovelace: bigint;
  durationMs: number;
}

export type Position =
  | { kind: "offer"; name: string; utxo: UtxoRef; terms: LoanTerms; expiresAt: number }
  | {
      kind: "active";
      name: string;
      utxo: UtxoRef;
      terms: LoanTerms;
      borrowerAddress: string;
      reserveLovelace: bigint;
      repayFrom: number;
      defaultFrom: number;
    };

export type DecodePosition = (utxo: ChainUtxo, deployment: Deployment) => Position | null;
export type Faucet = (
  deployment: Deployment,
  address: string,
  amounts: { usdc: bigint; lovelace?: bigint },
) => Promise<string>;

export interface Sdk {
  decodePosition: DecodePosition | null;
  decodeSettings: DecodeSettings | null;
  faucet: Faucet | null;
}

const isFunction = (value: unknown): value is (...args: never[]) => unknown =>
  typeof value === "function";

async function importIfPresent(path: string): Promise<Record<string, unknown> | null> {
  if (!existsSync(path)) return null;
  return (await import(pathToFileURL(path).href)) as Record<string, unknown>;
}

/**
 * The faucet signs with the deployer mnemonic; without one every call would fail, so the faucet
 * is reported unavailable (503) instead (FAU-1). An SDK without `loadEnv` can't be asked: assume
 * the key is there and let a failing call say so.
 */
function hasDeployerKey(loadEnv: unknown, logger: Logger): boolean {
  if (!isFunction(loadEnv)) return true;
  try {
    const env = (loadEnv as () => { deployerMnemonic?: unknown })();
    const words = env.deployerMnemonic;
    return Array.isArray(words) && words.length > 0;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "could not read the deployer key");
    return false;
  }
}

/**
 * Loads the built SDK (`off-chain/dist`) at runtime, so the backend builds and tests without it.
 * A missing export disables its feature instead of crashing (AGENTS.md rule 4).
 */
export async function loadSdk(distDir: string, logger: Logger): Promise<Sdk> {
  const sdk: Sdk = { decodePosition: null, decodeSettings: null, faucet: null };
  try {
    const main = await importIfPresent(`${distDir}/index.js`);
    const node = await importIfPresent(`${distDir}/node.js`);
    if (isFunction(main?.decodePosition))
      sdk.decodePosition = main.decodePosition as DecodePosition;
    if (isFunction(main?.decodeSettings))
      sdk.decodeSettings = main.decodeSettings as DecodeSettings;
    if (isFunction(node?.faucet) && hasDeployerKey(node.loadEnv, logger)) {
      sdk.faucet = node.faucet as Faucet;
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "SDK failed to load");
  }
  if (!sdk.decodePosition) logger.warn("SDK decodePosition unavailable: the indexer is idle");
  if (!sdk.faucet) logger.warn("SDK faucet unavailable: POST /api/faucet answers 503");
  return sdk;
}
