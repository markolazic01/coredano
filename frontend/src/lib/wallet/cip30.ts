// Browser wallets (Eternl, Lace, Vespr, ...) through MeshJS BrowserWallet.
// Mesh is loaded on demand, so screens that never sign stay light.
import type { UTxO } from "@meshsdk/common";
import type { Network } from "../env";
import {
  pickCollateral,
  WalletError,
  type ConnectedWallet,
  type WalletAdapter,
} from "./types";

export interface BrowserWalletLike {
  getChangeAddress(): Promise<string>;
  getRewardAddresses(): Promise<string[]>;
  getNetworkId(): Promise<number>;
  getUtxos(): Promise<UTxO[]>;
  getCollateral(): Promise<UTxO[]>;
  signTx(
    unsignedTx: string,
    partialSign?: boolean,
    returnFullTx?: boolean,
  ): Promise<string>;
}

export interface Cip30Module {
  BrowserWallet: {
    getAvailableWallets(): Promise<
      { id: string; name: string; icon: string }[]
    >;
    enable(walletName: string): Promise<BrowserWalletLike>;
  };
}

export const loadMeshWallet = (): Promise<Cip30Module> =>
  import("@meshsdk/wallet");

// Preview, preprod and the devnet are all testnets (network id 0).
const NETWORK_ID: Record<Network, number> = {
  preview: 0,
  preprod: 0,
  devnet: 0,
};

/** CIP-30 errors are `{ code, info }`; code 2 from signTx is a user decline. */
function signError(e: unknown): WalletError {
  const info =
    typeof e === "object" && e !== null && "info" in e
      ? String(e.info)
      : e instanceof Error
        ? e.message
        : String(e);
  const code =
    typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
  const declined = code === 2 || /declin|reject|cancel/i.test(info);
  return declined
    ? new WalletError("sign-declined", "You declined to sign.", e)
    : new WalletError("unknown", "The wallet could not sign.", e);
}

async function connectCip30(
  mod: Cip30Module,
  id: string,
  name: string,
  network: Network,
): Promise<ConnectedWallet> {
  let wallet: BrowserWalletLike;
  try {
    wallet = await mod.BrowserWallet.enable(id);
  } catch (e) {
    throw new WalletError("refused", `${name} did not connect.`, e);
  }
  let networkId: number, stakeAddress: string | undefined, address: string;
  try {
    networkId = await wallet.getNetworkId();
    [stakeAddress] = await wallet.getRewardAddresses();
    address = await wallet.getChangeAddress();
  } catch (e) {
    throw new WalletError(
      "locked",
      `${name} did not answer. Unlock it and try again.`,
      e,
    );
  }
  if (networkId !== NETWORK_ID[network]) {
    throw new WalletError(
      "wrong-network",
      `Switch ${name} to the ${network} test network.`,
    );
  }
  return {
    id,
    name,
    kind: "cip30",
    address,
    stakeAddress,
    check: async () => {
      try {
        const [net, [stake], change] = await Promise.all([
          wallet.getNetworkId(),
          wallet.getRewardAddresses(),
          wallet.getChangeAddress(),
        ]);
        return {
          networkOk: net === NETWORK_ID[network],
          stakeAddress: stake,
          address: change,
        };
      } catch (e) {
        throw new WalletError(
          "locked",
          `${name} did not answer. Unlock it and try again.`,
          e,
        );
      }
    },
    getUtxos: () => wallet.getUtxos(),
    getCollateral: async () =>
      (await wallet.getCollateral())[0] ??
      pickCollateral(await wallet.getUtxos()),
    signTx: async (tx) => {
      try {
        // Partial sign: most transactions carry certificates of a position's stake script, which
        // the script witnesses, not the wallet. Without it Lace refuses to sign at all ("the
        // wallet does not have the secret key associated with some of the inputs or certificates").
        return await wallet.signTx(tx, true, true);
      } catch (e) {
        throw signError(e);
      }
    },
  };
}

/** CIP-30 `isEnabled`: already authorised, so a reload may reconnect without a prompt. */
function isEnabledFor(id: string): () => Promise<boolean> {
  return async () => {
    const injected = (
      globalThis as {
        cardano?: Record<
          string,
          { isEnabled?: () => Promise<boolean> } | undefined
        >;
      }
    ).cardano?.[id];
    return injected?.isEnabled ? injected.isEnabled() : false;
  };
}

/** One adapter per installed CIP-30 wallet. */
export async function cip30Adapters(
  network: Network,
  load: () => Promise<Cip30Module> = loadMeshWallet,
): Promise<WalletAdapter[]> {
  const mod = await load();
  const installed = await mod.BrowserWallet.getAvailableWallets();
  return installed.map((w) => ({
    id: w.id,
    name: w.name,
    icon: w.icon,
    kind: "cip30",
    connect: () => connectCip30(mod, w.id, w.name, network),
    isEnabled: isEnabledFor(w.id),
  }));
}
