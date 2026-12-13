import { loadAdaHistory } from "../lib/adaHistory";
import { createApiClient } from "../lib/api/client";
import type { AppEnv } from "../lib/env";
import { sdkTxBuilders } from "../lib/tx/sdk";
import { chainProbe, cip30Adapters } from "../lib/wallet/cip30";
import type { WalletAdapter } from "../lib/wallet/types";
import type { AppDeps } from "./deps";

/** The backend's keyless Blockfrost-compatible proxy: chain reads for building transactions. */
const chainUrl = (env: AppEnv) => `${env.backendUrl}/api/chain`;

async function devnetDemoWallets(env: AppEnv): Promise<WalletAdapter[]> {
  // A literal import.meta.env check, so a preprod build drops the demo-wallet chunk (QUALITY.md, Security rules: Frontend).
  if (import.meta.env.VITE_NETWORK !== "devnet") return [];
  const { demoAdapters, parseDemoSeeds } = await import("../lib/wallet/demo");
  const { blockfrostUtxoFetcher } =
    await import("../lib/wallet/blockfrostUtxos");
  return demoAdapters({
    network: env.network,
    seeds: parseDemoSeeds(import.meta.env.VITE_DEMO_WALLETS),
    fetchUtxos: blockfrostUtxoFetcher(chainUrl(env)),
  });
}

export function defaultDeps(env: AppEnv): AppDeps {
  const api = createApiClient(env.backendUrl);
  return {
    env,
    api,
    // WAL-2: a devnet build offers only the demo wallets; a wallet code load failure is not "none installed" (WAL-3).
    listWallets: () =>
      env.network === "devnet"
        ? devnetDemoWallets(env)
        : // Preview and preprod share a network id: the probe tells a wallet on the other one.
          cip30Adapters(env.network, undefined, chainProbe(chainUrl(env))),
    builders: sdkTxBuilders({
      network: env.network,
      chainUrl: chainUrl(env),
      config: () => api.config(),
    }),
    now: () => Date.now(),
    confirmPollMs: 2_000,
    adaHistory: () => loadAdaHistory(),
  };
}
