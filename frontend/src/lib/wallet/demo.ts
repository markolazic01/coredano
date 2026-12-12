// Devnet demo wallets: funded accounts held in the browser. They must never
// exist on preprod (QUALITY.md, Security rules: Frontend).
import type { CreateMeshWalletOptions } from "@meshsdk/wallet";
import type { UTxO } from "@meshsdk/common";
import type { Network } from "../env";
import {
  pickCollateral,
  WalletError,
  type ConnectedWallet,
  type WalletAdapter,
} from "./types";

export interface DemoSeed {
  label: string;
  words: string[];
}

export interface MeshWalletLike {
  getChangeAddress(): Promise<string>;
  getRewardAddresses(): Promise<string[]>;
  signTx(unsignedTx: string, partialSign?: boolean): Promise<string>;
}

export interface MeshWalletModule {
  MeshWallet: new (options: CreateMeshWalletOptions) => MeshWalletLike;
}

export interface DemoDeps {
  network: Network;
  seeds: DemoSeed[];
  fetchUtxos(address: string): Promise<UTxO[]>;
  load?: () => Promise<MeshWalletModule>;
}

const loadMesh = (): Promise<MeshWalletModule> => import("@meshsdk/wallet");

/** Parses `VITE_DEMO_WALLETS`: `[{ "label": "...", "words": "w1 w2 ..." }]`. */
export function parseDemoSeeds(raw: string | undefined): DemoSeed[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const { label, words } = item as Record<string, unknown>;
    if (typeof label !== "string" || typeof words !== "string") return [];
    const list = words.trim().split(/\s+/);
    return list.length >= 12 ? [{ label, words: list }] : [];
  });
}

export function demoAdapters(deps: DemoDeps): WalletAdapter[] {
  if (deps.network !== "devnet") return [];
  const load = deps.load ?? loadMesh;
  return deps.seeds.map((seed, i) => ({
    id: `demo-${String(i)}`,
    name: seed.label,
    kind: "demo",
    // The seed lives in the page, so a reload reconnects without asking.
    isEnabled: () => Promise.resolve(true),
    connect: async (): Promise<ConnectedWallet> => {
      const { MeshWallet } = await load();
      const wallet = new MeshWallet({
        networkId: 0,
        key: { type: "mnemonic", words: seed.words },
      });
      const address = await wallet.getChangeAddress();
      const [stakeAddress] = await wallet.getRewardAddresses();
      return {
        id: `demo-${String(i)}`,
        name: seed.label,
        kind: "demo",
        address,
        stakeAddress,
        getUtxos: () => deps.fetchUtxos(address),
        getCollateral: async () =>
          pickCollateral(await deps.fetchUtxos(address)),
        signTx: async (tx) => {
          try {
            return await wallet.signTx(tx, true);
          } catch (e) {
            throw new WalletError(
              "unknown",
              "The demo wallet could not sign.",
              e,
            );
          }
        },
      };
    },
  }));
}
