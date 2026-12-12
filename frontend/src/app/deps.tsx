import { createContext, use, type ReactNode } from "react";
import type { AdaHistory } from "../lib/adaHistory";
import type { ApiClient } from "../lib/api/client";
import type { AppEnv } from "../lib/env";
import type { TxBuilders } from "../lib/tx/builders";
import type { WalletAdapter } from "../lib/wallet/types";

/** Everything a screen reaches outside itself. Tests pass mocks. */
export interface AppDeps {
  env: AppEnv;
  api: ApiClient;
  listWallets: () => Promise<WalletAdapter[]>;
  builders: TxBuilders;
  now: () => number;
  /** how often to ask the backend whether a submitted transaction is indexed */
  confirmPollMs: number;
  /** the ADA close history (context only; the protocol price comes from the API) */
  adaHistory: () => Promise<AdaHistory>;
}

const DepsContext = createContext<AppDeps | null>(null);

export function DepsProvider({
  deps,
  children,
}: {
  deps: AppDeps;
  children: ReactNode;
}) {
  return <DepsContext value={deps}>{children}</DepsContext>;
}

export function useDeps(): AppDeps {
  const deps = use(DepsContext);
  if (!deps) throw new Error("useDeps outside DepsProvider");
  return deps;
}
