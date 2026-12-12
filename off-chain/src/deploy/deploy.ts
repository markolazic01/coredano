// Node-only: deploy(network). Mints the Settings NFT into its UTxO, fixes the
// tUSDC policy, publishes the YieldLoan reference script and writes
// deployments/<network>.json (INTERFACES.md section 2).
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  deserializeAddress,
  guard,
  mConStr0,
  mint,
  output,
  resolveNativeScriptHash,
  spend,
  stringToHex,
  TxBuilder,
  type BuiltTx,
  type MeshWallet,
  type NativeScript,
  type NetworkInput,
  type TxPart,
} from "@meshsdk/core";

import { networkFor } from "../yieldloan/chain.js";
import { encodeSettingsDatum, type ProtocolSettings } from "../yieldloan/datum.js";
import type { Deployment, DeploymentParams, Network } from "../yieldloan/types.js";
import {
  createProvider,
  loadEnv,
  ROOT_DIR,
  walletFrom,
  type ChainProvider,
  type Env,
} from "./env.js";
import { settingsScript, SETTINGS_TOKEN_NAME, yieldloanScript } from "./scripts.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// The Settings validator's bounds (on-chain/validators/settings.ak).
const PPM = 1_000_000;
const MIN_REPAY_WINDOW_MS = 60_000;
const MAX_VALIDITY_CAP_MS = 3 * HOUR;

/**
 * The Settings values per network. Devnet allows loans of a few minutes.
 * Preprod terms run from 14 days (the 7-day repay window always opens after
 * the loan does) up to 12 months.
 */
export const SETTINGS: Record<
  Network,
  DeploymentParams & { maxValidityMs: number; applyDelayMs: number }
> = {
  devnet: {
    minDurationMs: 2 * 60_000,
    maxDurationMs: 365 * DAY,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    minPrincipal: 1_000_000,
    maxValidityMs: 10 * 60_000,
    applyDelayMs: 60_000,
  },
  preprod: {
    minDurationMs: 14 * DAY,
    maxDurationMs: 365 * DAY,
    repayWindowMs: 7 * DAY,
    graceMs: 3 * DAY,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    minPrincipal: 1_000_000,
    maxValidityMs: HOUR,
    applyDelayMs: DAY,
  },
};

export const TUSDC = { assetName: stringToHex("tUSDC"), ticker: "tUSDC", decimals: 6 };

/** The tUSDC policy: any mint signed by the deployer key. */
export const tusdcPolicy = (deployerKeyHash: string): NativeScript => ({
  type: "sig",
  keyHash: deployerKeyHash,
});

/** Holds the reference script; a different script from the tUSDC policy, spendable by the deployer. */
const referenceHolder = (deployerKeyHash: string): NativeScript => ({
  type: "all",
  scripts: [{ type: "sig", keyHash: deployerKeyHash }],
});

export interface Deployer {
  env: Env;
  provider: ChainProvider;
  wallet: MeshWallet;
  address: string;
  keyHash: string;
  builder: TxBuilder;
  network: NetworkInput;
}

export async function connectDeployer(env: Env = loadEnv()): Promise<Deployer> {
  const provider = createProvider(env);
  const wallet = await walletFrom(env.deployerMnemonic, provider);
  const address = await wallet.getChangeAddress();
  const network = await networkFor(env.network, provider);
  const builder = new TxBuilder({ network, provider });
  return {
    env,
    provider,
    wallet,
    address,
    keyHash: deserializeAddress(address).pubKeyHash,
    builder,
    network,
  };
}

/** Sign with the deployer, submit and wait until the indexer sees the transaction. */
export async function submit(deployer: Deployer, built: BuiltTx): Promise<string> {
  await built.sign({ signers: deployer.wallet });
  await built.submit();
  await confirmed(deployer.provider, built.txHash);
  return built.txHash;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Wait until the indexer serves the transaction's outputs. Yaci Store does not
 * report `validContract`, which `BuiltTx.awaitInclusion` needs.
 */
export async function confirmed(
  provider: ChainProvider,
  txHash: string,
  tries = 120,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    const utxos = await provider.fetchUTxOs(txHash).catch(() => []);
    if (utxos.length > 0) return;
    await sleep(1_000);
  }
  throw new Error(`transaction ${txHash} was not confirmed`);
}

/** Below this the deployer asks the Yaci faucet for more; one faucet call sends 1,000 ADA. */
export const DEVNET_LOW_WATER_LOVELACE = 5_000_000_000n;
const DEVNET_TOP_UP_ADA = "20000";

const lovelaceIn = (utxos: { output: { amount: { unit: string; quantity: string }[] } }[]) =>
  utxos.reduce((sum, u) => {
    const ada = u.output.amount.find((a) => a.unit === "lovelace");
    return sum + BigInt(ada?.quantity ?? "0");
  }, 0n);

/**
 * On a devnet, fund the deployer from the Yaci faucet when it runs low. Called
 * at deploy and before every faucet send, so the faucet never runs dry.
 */
export async function fundOnDevnet(
  deployer: Pick<Deployer, "env" | "provider" | "address">,
  pollMs = 1_000,
): Promise<void> {
  if (deployer.env.network !== "devnet" || !("addressTopup" in deployer.provider)) return;
  const utxos = await deployer.provider.fetchAddressUTxOs(deployer.address);
  if (lovelaceIn(utxos) >= DEVNET_LOW_WATER_LOVELACE) return;
  await deployer.provider.addressTopup(deployer.address, DEVNET_TOP_UP_ADA);
  for (let tries = 0; tries < 60; tries++) {
    if ((await deployer.provider.fetchAddressUTxOs(deployer.address)).length > utxos.length) return;
    await sleep(pollMs);
  }
  throw new Error("the devnet faucet did not fund the deployer");
}

/**
 * The ranges the Settings validator admits (on-chain/validators/settings.ak),
 * checked before deploying so a bad value fails here and not on chain. Null when admissible.
 */
export function settingsProblem(s: ProtocolSettings): string | null {
  const rules: [boolean, string][] = [
    [s.minPrincipal > 0n, "min_principal must be positive"],
    [s.minDurationMs > s.repayWindowMs, "the shortest term must be longer than the repay window"],
    [s.minDurationMs <= s.maxDurationMs, "min_duration_ms is above max_duration_ms"],
    [s.feeFixedPpm >= 0 && s.feePerYearPpm >= 0, "fees cannot be negative"],
    [s.feeFixedPpm <= PPM && s.feePerYearPpm <= PPM, "a fee rate cannot be above 100%"],
    [s.repayWindowMs > 0, "the repay window must not be empty"],
    [s.repayWindowMs >= MIN_REPAY_WINDOW_MS, "the repay window must be at least a minute"],
    [s.graceMs >= 0, "grace cannot be negative"],
    [s.maxValidityMs > 0, "max_validity_ms must be positive"],
    [s.maxValidityMs <= MAX_VALIDITY_CAP_MS, "max_validity_ms cannot be above three hours"],
    [
      /^[0-9a-f]{56}$/.test(s.principal.policyId) && s.principal.assetName.length <= 64,
      "the principal asset needs a 28-byte policy id and a name of at most 32 bytes",
    ],
  ];
  return rules.find(([ok]) => !ok)?.[1] ?? null;
}

async function deploySettings(
  deployer: Deployer,
  settings: ProtocolSettings,
  applyDelayMs: number,
) {
  const problem = settingsProblem(settings);
  if (problem !== null) throw new Error(`Settings: ${problem}`);
  const [seed] = await deployer.wallet.getUtxos();
  if (seed === undefined) throw new Error("the deployer has no UTxOs");
  const { script, hash } = settingsScript(seed.input, deployer.keyHash, applyDelayMs);
  const parts: TxPart[] = [
    spend.pubKey({ utxo: seed, label: "seed" }),
    mint.plutus({
      script,
      // ContractsLibrary MintRedeemer: Mint { out_ix }, the Settings output's index.
      redeemer: { data: (tx) => mConStr0([BigInt(tx.output("settings"))]) },
      assets: { [SETTINGS_TOKEN_NAME]: 1n },
    }),
    output({
      address: deployer.builder.scriptAddress(script),
      value: { [hash + SETTINGS_TOKEN_NAME]: 1n },
      datum: { type: "inline", data: encodeSettingsDatum(settings) },
      label: "settings",
    }),
    guard.pubKey({ keyHash: deployer.keyHash, label: "admin" }),
  ];
  const built = await deployer.builder.build(parts, { payer: deployer.wallet });
  const txHash = await submit(deployer, built);
  const outputIndex = built.outputs.findIndex((o) => o.label === "settings");
  return { policyId: hash, tokenName: SETTINGS_TOKEN_NAME, utxo: { txHash, outputIndex } };
}

async function publishReferenceScript(deployer: Deployer, settingsPolicy: string) {
  const { script, hash } = yieldloanScript(settingsPolicy);
  const built = await deployer.builder.build(
    [
      output({
        address: deployer.builder.scriptAddress(referenceHolder(deployer.keyHash)),
        value: {},
        scriptRef: script,
        label: "reference",
      }),
    ],
    { payer: deployer.wallet },
  );
  const txHash = await submit(deployer, built);
  const outputIndex = built.outputs.findIndex((o) => o.label === "reference");
  return {
    scriptHash: hash,
    address: deployer.builder.scriptAddress(script),
    referenceScript: { txHash, outputIndex },
  };
}

export interface DeployOptions {
  env?: Env;
  /** Write deployments/<network>.json; true by default. */
  write?: boolean;
}

export function deploymentPath(network: Network): string {
  return resolve(ROOT_DIR, "deployments", `${network}.json`);
}

export async function deploy(network: Network, options: DeployOptions = {}): Promise<Deployment> {
  const env = { ...(options.env ?? loadEnv()), network };
  const deployer = await connectDeployer(env);
  await fundOnDevnet(deployer);
  const { applyDelayMs, maxValidityMs, ...params } = SETTINGS[network];
  const principal = { policyId: resolveNativeScriptHash(tusdcPolicy(deployer.keyHash)), ...TUSDC };
  const settings = await deploySettings(
    deployer,
    {
      ...params,
      version: 1,
      principal: { policyId: principal.policyId, assetName: principal.assetName },
      minPrincipal: BigInt(params.minPrincipal),
      maxValidityMs,
      treasuryAddress: deployer.address,
      paused: false,
    },
    applyDelayMs,
  );
  const yieldloan = await publishReferenceScript(deployer, settings.policyId);
  const deployment: Deployment = {
    network,
    deployedAt: new Date().toISOString(),
    yieldloan,
    settings,
    principal,
    params: { ...params, maxValidityMs },
  };
  if (options.write ?? true) {
    mkdirSync(resolve(ROOT_DIR, "deployments"), { recursive: true });
    writeFileSync(deploymentPath(network), `${JSON.stringify(deployment, null, 2)}\n`);
  }
  return deployment;
}
