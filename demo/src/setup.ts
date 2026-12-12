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

import {
  planWallet,
  priceFailure,
  probePrice,
  type Plan,
  type PriceProbe,
  type Step,
  type WalletState,
} from "./plan.js";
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
  let last: PriceProbe = { kind: "unreachable" };
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${backendUrl}/api/config`).catch(() => null);
    last = probePrice(res?.status ?? null, res ? await res.json().catch(() => null) : null);
    if (last.kind === "price") return last.usd;
    await sleep(2_000);
  }
  // The last answer says why (DEMO-3): down, not deployed, or no price yet.
  throw new Error(priceFailure(last));
}

async function devnetPool(indexerUrl: string): Promise<string> {
  const url = `${indexerUrl.replace(/[/]+$/, "")}/pools/registrations`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`the devnet indexer answered ${String(res.status)} for ${url}`);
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

const isLender = (w: Ready) => w.spec.role === "lender";
const topupAda = (w: Ready) => (isLender(w) ? 500_000n : 50_000n);
const usdcTarget = (w: Ready) => (isLender(w) ? 20_000n : 1_000n) * USDC;

/** What a wallet already holds on the devnet and the market, so done steps are skipped. */
async function walletState(
  provider: YaciProvider,
  deployment: Deployment,
  backendUrl: string,
  w: Ready,
): Promise<WalletState> {
  const utxos = await provider.fetchAddressUTxOs(w.address);
  const unit = deployment.principal.policyId + deployment.principal.assetName;
  const sum = (pick: (u: UTxO) => bigint) => utxos.reduce((acc, u) => acc + pick(u), 0n);
  const usdc = sum((u) => BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"));
  let delegated = false;
  let openTerms: number[] = [];
  if (isLender(w)) {
    const account = await provider.fetchAccountInfo(w.rewardAddress).catch(() => null);
    delegated = account?.active === true && Boolean(account.poolId);
    const res = await fetch(`${backendUrl}/api/offers?lender=${w.address}`);
    if (!res.ok) throw new Error(`the backend answered ${String(res.status)} for the offers`);
    const { offers } = (await res.json()) as { offers: { durationMs: number; status?: string }[] };
    openTerms = offers.filter((o) => o.status !== "expired").map((o) => o.durationMs);
  }
  return {
    lovelace: sum(lovelaceOf),
    hasCollateralUtxo: utxos.some(
      (u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA && lovelaceOf(u) <= 100n * ADA,
    ),
    usdc,
    delegated,
    openTerms,
  };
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
  terms: number[],
): Promise<number> {
  const { stake } = addressCredentials(w.address);
  if (stake === null) throw new Error(`${w.spec.label} has no stake credential`);
  const ctx = { deployment, fetcher: provider, network: "devnet" as const };
  for (const durationMs of terms) {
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
  return terms.length;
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

  // Each wallet's remaining steps, read from the chain and the backend (DEMO-2): a rerun
  // against a running devnet only does what is missing.
  const plans = new Map<Ready, Plan>();
  for (const w of wallets) {
    const state = await walletState(provider, deployment, backendUrl, w);
    // Half the top-up counts as funded: seeded offers lock some of it.
    const plan = planWallet(state, {
      lender: isLender(w),
      lovelace: (topupAda(w) * ADA) / 2n,
      usdc: usdcTarget(w) / 2n,
      terms: TERMS_MS,
    });
    plans.set(w, plan);
    const todo = plan.todo.length === 0 ? "ready, skipped" : `to do: ${plan.todo.join(", ")}`;
    log(`${w.spec.label.padEnd(9)} ${todo}`);
  }
  const needs = (w: Ready, step: Step) => plans.get(w)?.todo.includes(step) === true;

  for (const w of wallets) {
    if (needs(w, "fund")) await provider.addressTopup(w.address, topupAda(w).toString());
    if (needs(w, "collateral")) {
      await provider.addressTopup(w.address, COLLATERAL_UTXO_ADA.toString());
    }
  }

  const toFaucet = wallets.filter((w) => needs(w, "faucet"));
  if (toFaucet.length > 0) {
    log("sending tUSDC from the faucet");
    const deployer = await connectDeployer(env);
    for (const w of toFaucet) {
      await faucet(deployment, w.address, { usdc: usdcTarget(w) }, deployer);
    }
  }

  const toDelegate = wallets.filter((w) => needs(w, "delegate"));
  if (toDelegate.length > 0) {
    const pool = await devnetPool(env.indexerUrl);
    log(`registering the lenders' stake keys and delegating to ${pool}`);
    await Promise.all(toDelegate.map((w) => delegate(provider, w, pool)));
  }

  const toSeed = wallets.filter((w) => needs(w, "seed"));
  if (toSeed.length > 0) {
    const adaUsd = await backendPrice(backendUrl);
    log(`seeding offers at ADA = $${adaUsd.toFixed(4)}`);
    const counts = await Promise.all(
      toSeed.map((w) => seedOffers(provider, deployment, w, adaUsd, plans.get(w)?.seedTerms ?? [])),
    );
    log(`${String(counts.reduce((a, b) => a + b, 0))} new offers on the market`);
  }
  for (const w of wallets) log(`${w.spec.label.padEnd(9)} ${w.address}`);
}

main().catch((err: unknown) => {
  process.stderr.write(`demo setup failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
