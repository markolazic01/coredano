// `just demo`, after deploy and backend start: fund the demo wallets, make sure the price
// record holds a fresh price, then walk every scenario of scenarios.ts until each position
// shows what DEMO.md promises. A rerun resumes where the last run stopped (story.ts).
//
//   npx tsx src/seed.ts            # uses demoConfig() (DEMO_* variables, config.ts)
//   npx tsx src/seed.ts --dry-run  # prints config, wallets and scenarios; touches nothing
//   npx tsx src/seed.ts --quick-offer  # one more 2-minute offer from Lender A, for a live repay
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { actorOf, addressOf, performStep, publishPrice, type Actor, type Deps } from "./act.js";
import { api, type PositionView } from "./api.js";
import {
  devnetProvider,
  lovelaceOf,
  openWallet,
  pickCollateral,
  topup,
  unitOf,
  until,
} from "./chain.js";
import { demoConfig, type DemoConfig } from "./config.js";
import { readDeployment } from "./deployments.js";
import { fundedAt, planWallet, TARGETS, topupAmount } from "./plan.js";
import { FALLBACK_USD, priceAction, recordFor } from "./price.js";
import { QUICK_OFFER, SCENARIOS, type Scenario } from "./scenarios.js";
import { loadSdk } from "./sdk.js";
import { findPosition, meetsExpectation, planRound, stepDone } from "./story.js";
import { termWords } from "./clock.js";
import { allWallets, type DemoWallet } from "./wallets.js";

const log = (msg: string) => {
  process.stdout.write(`  ${msg}\n`);
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Give up seeding after this long (the slowest story, a default, takes about 5 minutes). */
const SEED_TIMEOUT_MS = 15 * 60_000;

async function fund(c: DemoConfig, d: Deps, wallets: DemoWallet[]): Promise<void> {
  const unit = d.deployment.principal.policyId + d.deployment.principal.assetName;
  for (const w of wallets) {
    const a = actorOf(d, w.label);
    const utxos = await d.provider.fetchAddressUTxOs(a.address);
    const state = {
      lovelace: utxos.reduce((s, u) => s + lovelaceOf(u), 0n),
      hasCollateralUtxo: pickCollateral(utxos) !== null,
      usdc: utxos.reduce((s, u) => s + unitOf(u, unit), 0n),
    };
    const full = TARGETS[w.role];
    const todo = planWallet(state, fundedAt(full));
    if (todo.length === 0) continue;
    log(`${w.label.padEnd(14)} ${todo.join(", ")}`);
    if (todo.includes("fund")) await topup(c.adminUrl, a.address, topupAmount(full));
    if (todo.includes("collateral")) await topup(c.adminUrl, a.address, 20n);
    if (todo.includes("faucet"))
      await d.sdk.faucet(d.deployment, a.address, { usdc: 2n * full.usdc });
  }
}

/** Waits for the backend's price; seeds one when it has none (offline devnet, updater off). */
async function ensurePrice(c: DemoConfig, d: Deps): Promise<void> {
  const client = api(c.backendUrl);
  const first = await until(
    () => client.price(),
    (p) => p !== null,
    60_000,
    3_000,
  );
  const decimals = d.deployment.principal.decimals;
  const fallback = recordFor(c.priceUsd ?? FALLBACK_USD, decimals, 0);
  const target = c.priceUsd === null ? null : fallback;
  const action = priceAction(first, Date.now(), target, fallback);
  if (action.kind === "none") {
    log(`price record: 1 ADA = $${String(first?.adaPrice ?? "?")}, fresh`);
    return;
  }
  log(
    `price record: ${action.kind} at ${String(action.record.num)}/${String(action.record.den)} units per ADA`,
  );
  await publishPrice(d, action.record);
  await until(
    () => client.price(),
    (p) => p?.fresh === true,
    120_000,
  );
}

async function firstPool(c: DemoConfig): Promise<string> {
  const res = await fetch(`${c.backendUrl}/api/pools`);
  const body = (await res.json()) as { pools?: { id: string }[] };
  const pool = body.pools?.[0]?.id;
  if (pool === undefined) throw new Error("the backend lists no stake pool (GET /api/pools)");
  return pool;
}

async function seedScenarios(c: DemoConfig, d: Deps): Promise<Map<string, PositionView | null>> {
  const client = api(c.backendUrl);
  const addr = addressOf(d);
  const deadline = Date.now() + SEED_TIMEOUT_MS;
  const created = new Map<string, string>();
  for (;;) {
    const all = await client.positions();
    const now = Date.now();
    const views = new Map(
      SCENARIOS.map((s) => {
        const known = created.get(s.id);
        const found =
          known === undefined
            ? findPosition(s, all, now, addr)
            : (all.find((v) => v.id === known) ?? null);
        return [s.id, found] as const;
      }),
    );
    const round = planRound(SCENARIOS, views, now, addr);
    for (const x of round.stuck) log(`! ${x.scenario.id}: ${x.why} (a rerun starts it over)`);
    if (round.acts.length === 0 && round.waitUntil === null) return views;
    if (Date.now() > deadline) throw new Error("seeding did not finish in 15 minutes");
    await Promise.all(
      round.acts.map(async ({ scenario, step, actor }) => {
        const view = views.get(scenario.id) ?? null;
        const { positionId, txHash } = await performStep(d, scenario, step, actor, view);
        if (step === "create") created.set(scenario.id, positionId);
        log(
          `${scenario.id.padEnd(22)} ${step.padEnd(15)} by ${actor.padEnd(10)} ${txHash.slice(0, 12)}…`,
        );
        // The indexer must see it before the next round reads it, or the step would repeat.
        await until(
          () => client.position(positionId),
          (v) => stepDone(step, scenario, v, addr),
          90_000,
        );
      }),
    );
    if (round.acts.length === 0 && round.waitUntil !== null) {
      await sleep(Math.max(1_000, Math.min(round.waitUntil - Date.now(), 30_000)));
    }
  }
}

function summary(views: Map<string, PositionView | null>): string {
  return SCENARIOS.map((s: Scenario) => {
    const v = views.get(s.id) ?? null;
    const ok = meetsExpectation(s, v) ? "✓" : "…";
    const where = v === null ? "missing" : `${v.state}/${v.phase} ${v.id.slice(0, 8)}`;
    return `${ok} ${s.id.padEnd(22)} ${where.padEnd(32)} ${s.story}`;
  }).join("\n");
}

async function main(): Promise<void> {
  const c = demoConfig();
  const wallets = allWallets(c.walletNamespace, c.e2eWallets);
  if (process.argv.includes("--dry-run")) {
    process.stdout.write(
      `${JSON.stringify({ ...c, wallets: wallets.map((w) => w.label) }, null, 2)}\n`,
    );
    for (const s of SCENARIOS)
      log(`${s.id.padEnd(22)} ${termWords(s.termMs, "devnet").padEnd(20)} ${s.path.join(" → ")}`);
    return;
  }
  const deployment = readDeployment(c.deploymentFile, "devnet");
  const sdk = await loadSdk(c);
  const provider = devnetProvider(c);
  const actors = new Map<string, Actor>();
  for (const w of wallets) {
    const wallet = await openWallet(w.words, provider);
    actors.set(w.label, { label: w.label, wallet, address: await wallet.getChangeAddress() });
  }
  const health = await api(c.backendUrl).health();
  if (health.network !== "devnet")
    throw new Error(`the backend runs on ${health.network}, not the devnet`);
  const deps: Deps = { sdk, provider, deployment, pool: await firstPool(c), actors };
  if (process.argv.includes("--quick-offer")) {
    const { positionId } = await performStep(deps, QUICK_OFFER, "create", QUICK_OFFER.lender, null);
    log(`quick offer ${positionId}: ${QUICK_OFFER.story}`);
    return;
  }

  log("funding the demo wallets (done steps are skipped)");
  await fund(c, deps, wallets);
  // Freshly funded UTxOs must be on chain before the first transaction spends them.
  await sleep(3_000);
  await ensurePrice(c, deps);
  log(`seeding ${String(SCENARIOS.length)} positions (about 5 minutes on a fresh chain)`);
  const views = await seedScenarios(c, deps);
  const table = summary(views);
  process.stdout.write(`${table}\n`);
  mkdirSync(c.runDir, { recursive: true });
  writeFileSync(
    resolve(c.runDir, "scenarios.json"),
    JSON.stringify(
      SCENARIOS.map((s) => ({ id: s.id, story: s.story, positionId: views.get(s.id)?.id ?? null })),
      null,
      2,
    ),
  );
  for (const w of wallets.slice(0, 6))
    log(`${w.label.padEnd(10)} ${actorOf(deps, w.label).address}`);
}

main().catch((err: unknown) => {
  process.stderr.write(
    `demo seeding failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
