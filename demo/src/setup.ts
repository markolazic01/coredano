// `just demo`, after deploy: fund the demo wallets, register and delegate the
// lenders' stake keys (so the collateral they lend against really earns them
// rewards), then seed real offers from three lenders. Devnet only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  certificate,
  TxBuilder,
  type MeshWallet,
  type UTxO,
  type YaciProvider,
} from "@meshsdk/core";
import {
  addressCredentials,
  buildCreateOfferTx,
  connectDeployer,
  createProvider,
  faucet,
  loadEnv,
  networkFor,
  termsForLoanSize,
  walletFrom,
  type Deployment,
} from "coredano-off-chain/node";

import { demoWallets, type DemoWallet } from "./wallets.js";

const ROOT = resolve(import.meta.dirname, "..", "..");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ADA = 1_000_000n;
const USDC = 1_000_000n;

/** Terms on offer: the devnet's minute-long demo terms, then 1 and 12 months. */
const TERMS_MS = [2 * MINUTE, 5 * MINUTE, 30 * MINUTE, 30 * DAY, 365 * DAY];
const COLLATERAL_ADA = 2_000n;
/** A small pure-ADA UTxO kept apart as script collateral. */
const COLLATERAL_UTXO_ADA = 20n;

const log = (msg: string) => {
  process.stdout.write(`  ${msg}\n`);
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Ready {
  spec: DemoWallet;
  wallet: MeshWallet;
  address: string;
  rewardAddress: string;
}

async function confirmed(provider: YaciProvider, txHash: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await provider.fetchUTxOs(txHash).catch(() => [])).length > 0) return;
    await sleep(1_000);
  }
  throw new Error(`transaction ${txHash} was not confirmed`);
}

async function backendPrice(backendUrl: string): Promise<number> {
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${backendUrl}/api/config`).catch(() => null);
    if (res?.ok) {
      const { adaUsd } = (await res.json()) as { adaUsd: number | null };
      if (adaUsd !== null) return adaUsd;
    }
    await sleep(2_000);
  }
  throw new Error("the backend has no ADA price: it needs internet access on its first run");
}

async function devnetPool(indexerUrl: string): Promise<string> {
  const res = await fetch(`${indexerUrl.replace(/\/+$/, "")}/pools/registrations`);
  const [pool] = (await res.json()) as { pool_id_bech32: string }[];
  if (pool === undefined) throw new Error("the devnet has no stake pool");
  return pool.pool_id_bech32;
}

const pureAda = (u: UTxO) => u.output.amount.every((a) => a.unit === "lovelace");
const lovelaceOf = (u: UTxO) =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

function collateralOf(utxos: UTxO[]): UTxO {
  const small = utxos.filter((u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA);
  small.sort((a, b) => Number(lovelaceOf(a) - lovelaceOf(b)));
  const [pick] = small;
  if (pick === undefined) throw new Error("no pure-ADA UTxO for collateral");
  return pick;
}

async function fund(provider: YaciProvider, w: Ready): Promise<void> {
  const ada = w.spec.role === "lender" ? "500000" : "50000";
  await provider.addressTopup(w.address, ada);
  await provider.addressTopup(w.address, COLLATERAL_UTXO_ADA.toString());
}

async function delegate(provider: YaciProvider, w: Ready, pool: string): Promise<void> {
  const builder = new TxBuilder({ network: await networkFor("devnet", provider), provider });
  const built = await builder.build(
    [certificate.stakeRegistrationAndDelegation({ stake: w.rewardAddress, pool })],
    { payer: w.wallet },
  );
  await built.sign({ signers: w.wallet });
  await built.submit();
  await confirmed(provider, built.txHash);
}

async function seedOffers(
  provider: YaciProvider,
  deployment: Deployment,
  w: Ready,
  adaUsd: number,
): Promise<number> {
  const { stake } = addressCredentials(w.address);
  if (stake === null) throw new Error(`${w.spec.label} has no stake credential`);
  const ctx = { deployment, fetcher: provider, network: "devnet" as const };
  for (const durationMs of TERMS_MS) {
    const loan = termsForLoanSize({
      collateralLovelace: COLLATERAL_ADA * ADA,
      adaUsd,
      loanSizePct: w.spec.loanSizePct ?? 40,
      durationMs,
      principal: deployment.principal,
      extraRepayPct: durationMs >= DAY ? 1 : 0,
    });
    const utxos = await provider.fetchAddressUTxOs(w.address);
    const built = await buildCreateOfferTx(ctx, {
      walletAddress: w.address,
      walletUtxos: utxos,
      collateralUtxo: collateralOf(utxos),
      terms: { ...loan, lenderAddress: w.address, lenderStake: stake },
      expiresAt: Date.now() + 7 * DAY,
    });
    await built.sign({ signers: w.wallet });
    await built.submit();
    await confirmed(provider, built.txHash);
  }
  return TERMS_MS.length;
}

async function main(): Promise<void> {
  const backendUrl = process.argv[2] ?? "http://localhost:8787";
  const env = loadEnv();
  if (env.network !== "devnet") throw new Error("the demo setup runs on the devnet only");
  const provider = createProvider(env) as YaciProvider;
  const deployment = JSON.parse(
    readFileSync(resolve(ROOT, "deployments", "devnet.json"), "utf8"),
  ) as Deployment;

  const wallets: Ready[] = [];
  for (const spec of demoWallets()) {
    const wallet = await walletFrom(spec.words.split(" "), provider);
    const [rewardAddress] = await wallet.getRewardAddresses();
    if (rewardAddress === undefined) throw new Error(`${spec.label} has no reward address`);
    wallets.push({ spec, wallet, address: await wallet.getChangeAddress(), rewardAddress });
  }

  log("funding the demo wallets with tADA");
  for (const w of wallets) await fund(provider, w);

  log("sending tUSDC from the faucet");
  const deployer = await connectDeployer(env);
  for (const w of wallets) {
    const usdc = (w.spec.role === "lender" ? 20_000n : 1_000n) * USDC;
    await faucet(deployment, w.address, { usdc }, deployer);
  }

  const lenders = wallets.filter((w) => w.spec.role === "lender");
  const pool = await devnetPool(env.indexerUrl);
  log(`registering the lenders' stake keys and delegating to ${pool}`);
  await Promise.all(lenders.map((w) => delegate(provider, w, pool)));

  const adaUsd = await backendPrice(backendUrl);
  log(`seeding offers at ADA = $${adaUsd.toFixed(4)}`);
  const counts = await Promise.all(lenders.map((w) => seedOffers(provider, deployment, w, adaUsd)));
  log(`${String(counts.reduce((a, b) => a + b, 0))} offers on the market`);
  for (const w of wallets) log(`${w.spec.label.padEnd(9)} ${w.address}`);
}

main().catch((err: unknown) => {
  process.stderr.write(`demo setup failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
