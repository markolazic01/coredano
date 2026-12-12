// Node-only: deploy(network) in the order of INTERFACES.md section 1.1: admin
// (registered, reference script) → principal token policy → price record
// (admin) → Settings (admin, price NFT) → stake template → loan validator
// (reference script). Writes deployments/<network>.json (section 2).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  certificate,
  deserializeAddress,
  guard,
  mConStr0,
  mint,
  output,
  resolveNativeScriptHash,
  spend,
  stringToHex,
  TxBuilder,
  withdrawal,
  type BuiltTx,
  type MeshWallet,
  type NativeScript,
  type NetworkInput,
  type PlutusScript,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";

import { networkFor } from "../yieldloan/chain.js";
import {
  encodePriceRecord,
  encodeProtocolSettings,
  encodeSettingsDatum,
} from "../yieldloan/codec.js";
import { bech32Address, builderData, type PlutusJson } from "../yieldloan/data.js";
import { NETWORK_PARAMS, settingsFromParams } from "../yieldloan/presets.js";
import { priceRecordProblem, settingsProblem } from "../yieldloan/rules.js";
import {
  adminParams,
  applyParams,
  compiledCode,
  loanParams,
  settingsLikeParams,
  stakeTemplateOf,
  TITLES,
  rewardAddressOf,
  UNIT_REDEEMER,
} from "../yieldloan/scripts.js";
import { dayMs } from "../yieldloan/time.js";
import type {
  AssetId,
  Blueprint,
  Deployment,
  DeploymentParams,
  Hex,
  Network,
  PriceRecord,
  UtxoRef,
} from "../yieldloan/types.js";
import {
  createProvider,
  loadEnv,
  readTxOnce,
  ROOT_DIR,
  walletFrom,
  withReadRetry,
  type ChainProvider,
  type Env,
} from "./env.js";
import { loadBlueprint, PRICE_TOKEN_NAME, SETTINGS_TOKEN_NAME } from "./scripts.js";

export const TUSDC = { assetName: stringToHex("tUSDC"), ticker: "tUSDC", decimals: 6 };

/** The tUSDC policy: any mint signed by the deployer key. */
export const tusdcPolicy = (deployerKeyHash: string): NativeScript => ({
  type: "sig",
  keyHash: deployerKeyHash,
});

/** Holds reference scripts; spendable by the deployer, a different script from the tUSDC policy. */
export const referenceHolder = (deployerKeyHash: string): NativeScript => ({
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
  return connectWallet(env, env.deployerMnemonic);
}

/** The chain provider for a wallet: a hosted testnet one retries reads of just-confirmed txs. */
export const walletProvider = (env: Env): ChainProvider =>
  // A hosted testnet provider may answer "not found" for a transaction it just confirmed.
  env.network === "devnet" ? createProvider(env) : withReadRetry(createProvider(env));

/**
 * A mnemonic wallet with a builder on the configured chain (the deployer, the faucet). Pass the
 * `provider` of another wallet to share it: a submit through it then clears both UTxO caches.
 */
export async function connectWallet(
  env: Env,
  words: string[],
  provider: ChainProvider = walletProvider(env),
): Promise<Deployer> {
  const wallet = await walletFrom(words, provider);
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

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Wait until the indexer serves the transaction's outputs. Yaci Store does not report
 * `validContract`, which `BuiltTx.awaitInclusion` needs.
 */
export async function confirmed(
  provider: Pick<ChainProvider, "fetchUTxOs">,
  txHash: string,
  tries = 120,
  pollMs = 1_000,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    const utxos = await readTxOnce(provider, txHash).catch(() => []);
    if (utxos.length > 0) return;
    await sleep(pollMs);
  }
  throw new Error(`transaction ${txHash} was not confirmed`);
}

/** Sign with the deployer, submit and wait until the indexer sees the transaction. */
export async function submit(
  deployer: Deployer,
  built: BuiltTx,
  cosigners: MeshWallet[] = [],
): Promise<string> {
  await built.sign({ signers: [deployer.wallet, ...cosigners] });
  await built.submit();
  await confirmed(deployer.provider, built.txHash);
  return built.txHash;
}

/** Below this the deployer asks the Yaci faucet for more. */
export const DEVNET_LOW_WATER_LOVELACE = 5_000_000_000n;
const DEVNET_TOP_UP_ADA = "20000";

const lovelaceIn = (utxos: { output: { amount: { unit: string; quantity: string }[] } }[]) =>
  utxos.reduce((sum, u) => {
    const ada = u.output.amount.find((a) => a.unit === "lovelace");
    return sum + BigInt(ada?.quantity ?? "0");
  }, 0n);

/** On a devnet, fund the deployer from the Yaci faucet when it runs low. */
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

/** A ref to the output with `label` of a submitted transaction. */
function refOf(built: BuiltTx, label: string): UtxoRef {
  const outputIndex = built.outputs.findIndex((o) => o.label === label);
  if (outputIndex < 0) throw new Error(`no output ${label}`);
  return { txHash: built.txHash, outputIndex };
}

function utxoOf(built: BuiltTx, label: string): UTxO {
  const found = built.outputs.find((o) => o.label === label);
  if (found === undefined) throw new Error(`no output ${label}`);
  return {
    input: { txHash: built.txHash, outputIndex: found.outputIndex },
    output: {
      address: found.address,
      amount: Object.entries(found.value).map(([unit, q]) => ({ unit, quantity: String(q) })),
    },
  };
}

/** The lovelace locked with the price record and Settings at launch. */
export const INSTANCE_LOVELACE = 5_000_000n;

const plutus = (cbor: Hex): PlutusScript => ({ code: cbor, version: "V3" });

/**
 * The apply delay of each ContractsLibrary instance, per network (external review 2, item 2): a
 * Settings change proposed on a testnet applies a day later, so lenders see it coming; a price
 * five minutes later (the record may be an hour old, so the updater still keeps it fresh). The
 * devnet applies at once, so end-to-end tests run in minutes.
 */
export const APPLY_DELAY_MS: Record<Network, { settings: number; price: number }> = {
  devnet: { settings: 0, price: 0 },
  preview: { settings: 86_400_000, price: 300_000 },
  preprod: { settings: 86_400_000, price: 300_000 },
};

interface Admin {
  hash: Hex;
  cbor: Hex;
  rewardAddress: string;
  members: Hex[];
  threshold: number;
  referenceScript: UtxoRef;
  /** The member wallets that sign its approvals during the deploy. */
  signers: { wallet: MeshWallet; keyHash: Hex }[];
}

/** The admin's approval: its withdraw-zero (by reference) and its signers' signatures. */
function adminApproval(admin: Admin): TxPart[] {
  return [
    withdrawal.plutus({
      script: { reference: admin.referenceScript, scriptHash: admin.hash, version: "V3" },
      redeemer: { data: builderData(UNIT_REDEEMER) },
      amount: 0n,
      rewardAddress: admin.rewardAddress,
      label: "admin",
    }),
    ...admin.signers.map(({ keyHash }) => guard.pubKey({ keyHash, label: "admin member" })),
  ];
}

/** Whether a stake address is registered; an account the indexer does not know is not. */
export async function isRegistered(
  provider: Pick<ChainProvider, "fetchAccountInfo">,
  rewardAddress: string,
): Promise<boolean> {
  try {
    return (await provider.fetchAccountInfo(rewardAddress)).active;
  } catch {
    return false;
  }
}

/**
 * Runs `attempt` with the registration certificate unless the account is known to be registered.
 * When the node refuses it because the account is registered after all (a redeploy with the same
 * admin on a devnet, whose provider can't tell), it runs once more without the certificate. A
 * refused transaction never landed, so building another one is safe.
 */
export async function withRegistration<T>(
  registered: boolean,
  attempt: (register: boolean) => Promise<T>,
): Promise<T> {
  try {
    return await attempt(!registered);
  } catch (error) {
    if (registered || !describeError(error).includes("StakeKeyRegistered")) throw error;
    return attempt(false);
  }
}

/**
 * Whether an account is registered, as far as the provider can tell. Yaci Store (the devnet)
 * answers every stake address, registered or not, and MeshJS then reports it active, so on a
 * devnet the answer is always "no" and `withRegistration` handles an account that is.
 */
export async function knownRegistered(
  deployer: Pick<Deployer, "env" | "provider">,
  rewardAddress: string,
): Promise<boolean> {
  if (deployer.env.network === "devnet") return false;
  return isRegistered(deployer.provider, rewardAddress);
}

/**
 * An error and its causes, one per line: MeshJS puts the node's reason for a refused transaction
 * in `cause` (and in `details`), so printing the message alone hides why a deploy failed.
 */
export function describeError(error: unknown): string {
  const lines: string[] = [];
  let at: unknown = error;
  for (let depth = 0; at !== undefined && at !== null && depth < 5; depth++) {
    if (at instanceof Error) {
      const details = (at as Error & { details?: unknown }).details;
      const extra =
        details !== undefined && details !== null && Object.keys(details).length > 0
          ? ` ${JSON.stringify(details, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))}`
          : "";
      lines.push(`${depth === 0 ? "" : "caused by: "}${at.message}${extra}`);
      at = at.cause;
    } else {
      lines.push(
        `${depth === 0 ? "" : "caused by: "}${typeof at === "string" ? at : JSON.stringify(at)}`,
      );
      at = undefined;
    }
  }
  return lines.join("\n");
}

/** Step 1: the M-of-N admin, registered (its `publish` accepts registration) and published. */
async function deployAdmin(
  deployer: Deployer,
  blueprint: Blueprint,
  members: Hex[],
  threshold: number,
  signers: Admin["signers"],
): Promise<Admin> {
  const { cbor, hash } = applyParams(
    compiledCode(blueprint, TITLES.admin),
    adminParams(members, threshold),
  );
  const rewardAddress = rewardAddressOf(hash);
  const holder = deployer.builder.scriptAddress(referenceHolder(deployer.keyHash));
  // The admin's hash depends only on its members and threshold: a redeploy reuses it.
  const registered = await knownRegistered(deployer, rewardAddress);
  const built = await withRegistration(registered, async (register) => {
    const tx = await deployer.builder.build(
      [
        ...(register
          ? [
              certificate.stakeRegistration({
                stake: rewardAddress,
                witness: { plutus: plutus(cbor), redeemer: { data: builderData(UNIT_REDEEMER) } },
              }),
            ]
          : []),
        output({ address: holder, value: {}, scriptRef: plutus(cbor), label: "reference" }),
      ],
      { payer: deployer.wallet },
    );
    await submit(deployer, tx);
    return tx;
  });
  return {
    hash,
    cbor,
    rewardAddress,
    members,
    threshold,
    referenceScript: refOf(built, "reference"),
    signers,
  };
}

/**
 * Steps 3 and 4: a ContractsLibrary Settings instance (the price record or Settings): one-shot on a
 * deployer UTxO, governed by the admin, its script published for later propose / apply.
 */
async function launchInstance(
  deployer: Deployer,
  blueprint: Blueprint,
  admin: Admin,
  title: string,
  tokenName: Hex,
  applyDelayMs: number,
  current: PlutusJson,
) {
  const [seed] = await deployer.wallet.getUtxos();
  if (seed === undefined) throw new Error("the deployer has no UTxOs");
  const { cbor, hash } = applyParams(
    compiledCode(blueprint, title),
    settingsLikeParams(seed.input, admin.hash, tokenName, applyDelayMs),
  );
  const address = bech32Address({ type: "script", hash }, null);
  const holder = deployer.builder.scriptAddress(referenceHolder(deployer.keyHash));
  const built = await deployer.builder.build(
    [
      spend.pubKey({ utxo: seed, label: "seed" }),
      mint.plutus({
        script: plutus(cbor),
        // ContractsLibrary MintRedeemer: Mint { out_ix }, the instance output's index.
        redeemer: { data: (tx) => mConStr0([BigInt(tx.output("instance"))]) },
        assets: { [tokenName]: 1n },
      }),
      output({
        address,
        // Enough for a pending proposal's larger datum, so propose rarely needs a top-up.
        value: { lovelace: INSTANCE_LOVELACE, [hash + tokenName]: 1n },
        datum: { type: "inline", data: builderData(encodeSettingsDatum(current)) },
        label: "instance",
      }),
      output({ address: holder, value: {}, scriptRef: plutus(cbor), label: "reference" }),
      ...adminApproval(admin),
    ],
    { payer: deployer.wallet },
  );
  await submit(
    deployer,
    built,
    admin.signers.filter(({ keyHash }) => keyHash !== deployer.keyHash).map((s) => s.wallet),
  );
  return {
    scriptHash: hash,
    address,
    policyId: hash,
    tokenName,
    referenceScript: refOf(built, "reference"),
    utxo: utxoOf(built, "instance"),
  };
}

/** Step 6: the loan validator's reference script. */
async function publishLoan(deployer: Deployer, cbor: Hex): Promise<UtxoRef> {
  const holder = deployer.builder.scriptAddress(referenceHolder(deployer.keyHash));
  const built = await deployer.builder.build(
    [output({ address: holder, value: {}, scriptRef: plutus(cbor), label: "reference" })],
    { payer: deployer.wallet },
  );
  await submit(deployer, built);
  return refOf(built, "reference");
}

export interface DeployOptions {
  env?: Env;
  /** Admin members (key hashes) and threshold; default: the deployer key, 1-of-1. */
  admin?: { members: Hex[]; threshold: number };
  /**
   * The price record's own admin key (1-of-1), which signs its launch here and every propose and
   * apply later; default: PRICE_SIGNER_MNEMONIC. It must not be a protocol admin member.
   */
  priceSigner?: MeshWallet;
  /** Apply delays; default: `APPLY_DELAY_MS[network]`. */
  applyDelayMs?: { settings: number; price: number };
  params?: Partial<DeploymentParams>;
  /** The first price record; required (the CLI fetches it or reads PRICE_FIXED_USD). */
  price: PriceRecord;
  /** The blueprint; default: `loadBlueprint()`. */
  blueprint?: Blueprint;
  /** Where the treasury share goes; default: the deployer. */
  treasury?: string;
  /** Write deployments/<network>.json; true by default. */
  write?: boolean;
}

/**
 * `deployments/<network>.json`, or `DEPLOYMENT_FILE` (absolute, or relative to the repo root) when set, so a
 * second deployment on one devnet keeps its own file (demo IR-1; the backend reads the same key).
 */
export function deploymentPath(
  network: Network,
  source: Record<string, string | undefined> = process.env,
): string {
  const file = source.DEPLOYMENT_FILE?.trim() ?? "";
  if (file === "") return resolve(ROOT_DIR, "deployments", `${network}.json`);
  if (!file.endsWith(".json")) throw new Error("DEPLOYMENT_FILE must name a .json file");
  return resolve(ROOT_DIR, file);
}

export async function deploy(network: Network, options: DeployOptions): Promise<Deployment> {
  const env = { ...(options.env ?? loadEnv()), network };
  const blueprint = options.blueprint ?? loadBlueprint();
  const params: DeploymentParams = { ...NETWORK_PARAMS[network], ...options.params };
  const problem = priceRecordProblem(options.price);
  if (problem !== null) throw new Error(`price: ${problem}`);
  const deployer = await connectDeployer(env);
  await fundOnDevnet(deployer);
  const members = options.admin?.members ?? [deployer.keyHash];
  const threshold = options.admin?.threshold ?? 1;
  const treasury = options.treasury ?? deployer.address;
  const principal: AssetId & typeof TUSDC = {
    policyId: resolveNativeScriptHash(tusdcPolicy(deployer.keyHash)),
    ...TUSDC,
  };
  // Check Settings before spending anything: the price NFT is not known yet, so a placeholder.
  const draft = settingsFromParams(params, {
    principal,
    priceNft: { policyId: "00".repeat(28), assetName: PRICE_TOKEN_NAME },
    treasuryAddress: treasury,
  });
  const draftProblem = settingsProblem(draft);
  if (draftProblem !== null) throw new Error(`Settings: ${draftProblem}`);

  const priceWallet =
    options.priceSigner ??
    (env.priceSignerMnemonic.length > 0
      ? await walletFrom(env.priceSignerMnemonic, deployer.provider)
      : null);
  if (priceWallet === null) {
    throw new Error(
      "set PRICE_SIGNER_MNEMONIC (just -f off-chain/Justfile keygen): the price record has its own admin key",
    );
  }
  const priceKey = deserializeAddress(await priceWallet.getChangeAddress()).pubKeyHash;
  if (members.includes(priceKey)) {
    throw new Error("the price signer must not be a protocol admin member (PRICE_SIGNER_MNEMONIC)");
  }
  const delays = options.applyDelayMs ?? APPLY_DELAY_MS[network];

  const deployerSigner = [{ wallet: deployer.wallet, keyHash: deployer.keyHash }];
  const admin = await deployAdmin(
    deployer,
    blueprint,
    members,
    threshold,
    members.includes(deployer.keyHash) ? deployerSigner : [],
  );
  const priceAdmin = await deployAdmin(deployer, blueprint, [priceKey], 1, [
    { wallet: priceWallet, keyHash: priceKey },
  ]);
  const price = await launchInstance(
    deployer,
    blueprint,
    priceAdmin,
    TITLES.price,
    PRICE_TOKEN_NAME,
    delays.price,
    encodePriceRecord(options.price),
  );
  const settingsValue = {
    ...draft,
    priceNft: { policyId: price.policyId, assetName: PRICE_TOKEN_NAME },
  };
  const settings = await launchInstance(
    deployer,
    blueprint,
    admin,
    TITLES.settings,
    SETTINGS_TOKEN_NAME,
    delays.settings,
    encodeProtocolSettings(settingsValue, network),
  );
  const settingsNft = { policyId: settings.policyId, assetName: SETTINGS_TOKEN_NAME };
  const template = stakeTemplateOf(blueprint, settingsNft);
  const loan = applyParams(compiledCode(blueprint, TITLES.loan), loanParams(settingsNft, template));
  const referenceScript = await publishLoan(deployer, loan.cbor);
  const deployment: Deployment = {
    version: 1,
    network,
    deployedAt: new Date().toISOString(),
    dayMs: dayMs(network),
    loan: {
      scriptHash: loan.hash,
      policyId: loan.hash,
      address: bech32Address({ type: "script", hash: loan.hash }, null),
      referenceScript,
    },
    stake: { template },
    settings: {
      scriptHash: settings.scriptHash,
      address: settings.address,
      policyId: settings.policyId,
      tokenName: settings.tokenName,
      referenceScript: settings.referenceScript,
      applyDelayMs: delays.settings,
    },
    price: {
      scriptHash: price.scriptHash,
      address: price.address,
      policyId: price.policyId,
      tokenName: price.tokenName,
      applyDelayMs: delays.price,
      referenceScript: price.referenceScript,
    },
    admin: {
      scriptHash: admin.hash,
      rewardAddress: admin.rewardAddress,
      members,
      threshold,
      referenceScript: admin.referenceScript,
    },
    priceAdmin: {
      scriptHash: priceAdmin.hash,
      rewardAddress: priceAdmin.rewardAddress,
      members: priceAdmin.members,
      threshold: priceAdmin.threshold,
      referenceScript: priceAdmin.referenceScript,
    },
    principal,
    treasury,
    params,
  };
  if (options.write ?? true) {
    const path = deploymentPath(network);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
  }
  return deployment;
}
