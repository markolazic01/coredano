// Before any spec: the demo is up and on the devnet, the e2e wallets exist in the app and
// hold funds, and the price record is fresh. Fails with the reason, never half-way.
import {
  devnetProvider,
  lovelaceOf,
  openWallet,
  pickCollateral,
  topup,
  unitOf,
} from "../src/chain.js";
import { readDeployment } from "../src/deployments.js";
import { fundedAt, planWallet, TARGETS, topupAmount } from "../src/plan.js";
import { loadSdk } from "../src/sdk.js";
import { e2eWallets } from "../src/wallets.js";
import { cfg, rest } from "./support.js";

export default async function globalSetup(): Promise<void> {
  if (!cfg.e2eWallets) {
    throw new Error(
      "the e2e wallets are not in the app: run the side profile (`just -f demo/Justfile side`) or start the demo with DEMO_E2E_WALLETS=1",
    );
  }
  const health = await rest.health();
  if (!health.ok || health.network !== "devnet")
    throw new Error(`backend at ${cfg.backendUrl} is not a healthy devnet backend`);
  const deployment = readDeployment(cfg.deploymentFile, "devnet");
  const sdk = await loadSdk(cfg);
  const provider = devnetProvider(cfg);
  const unit = deployment.principal.policyId + deployment.principal.assetName;

  await Promise.all(
    e2eWallets(cfg.walletNamespace).map(async (w) => {
      const wallet = await openWallet(w.words, provider);
      const address = await wallet.getChangeAddress();
      const utxos = await provider.fetchAddressUTxOs(address);
      const full = TARGETS[w.role];
      const todo = planWallet(
        {
          lovelace: utxos.reduce((s, u) => s + lovelaceOf(u), 0n),
          hasCollateralUtxo: pickCollateral(utxos) !== null,
          usdc: utxos.reduce((s, u) => s + unitOf(u, unit), 0n),
        },
        fundedAt(full),
      );
      if (todo.includes("fund")) await topup(cfg.adminUrl, address, topupAmount(full));
      if (todo.includes("collateral")) await topup(cfg.adminUrl, address, 20n);
      return todo.includes("faucet") ? { address, usdc: 2n * full.usdc } : null;
    }),
  ).then(async (needUsdc) => {
    // The faucet spends the deployer's UTxOs: one at a time.
    for (const need of needUsdc) {
      if (need !== null) await sdk.faucet(deployment, need.address, { usdc: need.usdc });
    }
  });

  const price = await rest.price();
  if (price?.fresh !== true)
    throw new Error(
      "the price record is missing or stale: is the price keeper (side) or updater (main) running?",
    );
}
