import { loadAdaHistory } from "../lib/adaHistory";
import { createApiClient } from "../lib/api/client";
import type { AppEnv } from "../lib/env";
import { sdkTxBuilders } from "../lib/tx/sdk";
import { cip30Adapters } from "../lib/wallet/cip30";
import type { WalletAdapter } from "../lib/wallet/types";
import type { AppDeps } from "./deps";

/** The backend's keyless Blockfrost-compatible proxy: chain reads for building transactions. */
const chainUrl = (env: AppEnv) => `${env.backendUrl}/api/chain`;

async function devnetDemoWallets(env: AppEnv): Promise<WalletAdapter[]> {
  // A literal check on import.meta.env, so a preprod build drops this branch
  // and the demo-wallet chunk entirely (QUALITY.md, Security rules: Frontend).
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
    // WAL-2: a devnet build offers only the demo wallets; a browser wallet
    // there would read preprod UTxOs. A failure to load the wallet code is an
    // error for the picker, not "no wallet installed" (WAL-3).
    listWallets: () =>
      env.network === "devnet"
        ? devnetDemoWallets(env)
        : cip30Adapters(env.network),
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
