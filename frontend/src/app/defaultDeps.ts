import { createApiClient } from "../lib/api/client";
import type { AppEnv } from "../lib/env";
import { mockTxBuilders } from "../lib/tx/builders";
import { cip30Adapters } from "../lib/wallet/cip30";
import type { WalletAdapter } from "../lib/wallet/types";
import type { AppDeps } from "./deps";

const DEFAULT_DEVNET_INDEXER = "http://localhost:8080/api/v1";

async function devnetDemoWallets(env: AppEnv): Promise<WalletAdapter[]> {
  // A literal check on import.meta.env, so a preprod build drops this branch
  // and the demo-wallet chunk entirely (QUALITY.md, Security rules: Frontend).
  if (import.meta.env.VITE_NETWORK !== "devnet") return [];
  const { demoAdapters, parseDemoSeeds } = await import("../lib/wallet/demo");
  const { blockfrostUtxoFetcher } =
    await import("../lib/wallet/blockfrostUtxos");
  const configured = (import.meta.env.VITE_INDEXER_URL ?? "").trim();
  const indexer = configured === "" ? DEFAULT_DEVNET_INDEXER : configured;
  return demoAdapters({
    network: env.network,
    seeds: parseDemoSeeds(import.meta.env.VITE_DEMO_WALLETS),
    fetchUtxos: blockfrostUtxoFetcher(indexer),
  });
}

export function defaultDeps(env: AppEnv): AppDeps {
  return {
    env,
    api: createApiClient(env.backendUrl),
    listWallets: async () => {
      const [browser, demo] = await Promise.all([
        cip30Adapters(env.network).catch(() => []),
        devnetDemoWallets(env),
      ]);
      return [...demo, ...browser];
    },
    // Replaced by the SDK adapter at integration (TICKETS.md E1).
    builders: mockTxBuilders(),
    now: () => Date.now(),
    confirmPollMs: 2_000,
  };
}
