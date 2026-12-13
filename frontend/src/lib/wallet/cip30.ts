// Browser wallets through MeshJS BrowserWallet, loaded on demand.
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

/** Asks the app's chain about a transaction: known, unknown, or null when it could not tell. */
export type ChainProbe = (txHash: string) => Promise<boolean | null>;

/** The probe over the backend's `/api/chain/tx-status/<hash>`, which answers `{ confirmed }`. */
export function chainProbe(
  chainUrl: string,
  fetchFn: typeof fetch = fetch,
): ChainProbe {
  return async (txHash) => {
    const res = await fetchFn(`${chainUrl}/tx-status/${txHash}`);
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return typeof body === "object" &&
      body !== null &&
      "confirmed" in body &&
      typeof body.confirmed === "boolean"
      ? body.confirmed
      : null;
  };
}

/**
 * Preview and preprod share network id 0, so a wallet left on the other testnet passes the CIP-30
 * check. Its coins give it away: when the wallet holds UTxOs and the app's chain knows none of the
 * transactions that made them, the wallet is on another chain ("foreign"). An empty wallet, or a
 * chain that does not answer, proves nothing ("unknown").
 */
async function whereItsCoinsAre(
  wallet: BrowserWalletLike,
  probe: ChainProbe,
): Promise<"here" | "foreign" | "unknown"> {
  let utxos: UTxO[];
  try {
    utxos = await wallet.getUtxos();
  } catch {
    return "unknown";
  }
  const hashes = [...new Set(utxos.map((u) => u.input.txHash))].slice(0, 3);
  const known = await Promise.all(
    hashes.map((hash) => probe(hash).catch(() => null)),
  );
  if (known.some((k) => k === true)) return "here";
  return known.length > 0 && known.every((k) => k === false)
    ? "foreign"
    : "unknown";
}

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
  if (declined)
    return new WalletError("sign-declined", "You declined to sign.", e);
  // CIP-30 APIError -4: the account changed while the wallet was asking to sign.
  if (code === -4)
    return new WalletError(
      "account-changed",
      "Your wallet switched account. Nothing was sent. Reconnect to use the new one.",
      e,
    );
  if (/lock/i.test(info))
    return new WalletError(
      "locked",
      "Your wallet is locked. Unlock it and try again. Nothing was sent.",
      e,
    );
  return new WalletError("unknown", "The wallet could not sign.", e);
}

async function connectCip30(
  mod: Cip30Module,
  id: string,
  name: string,
  network: Network,
  probe?: ChainProbe,
): Promise<ConnectedWallet> {
  // Once the chain has known this wallet's coins it is not asked again: a wallet's newest output
  // is unknown for a few seconds after each of its own transactions.
  let seenOnChain = probe === undefined;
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
        let foreign = false;
        if (!seenOnChain && probe !== undefined) {
          const coins = await whereItsCoinsAre(wallet, probe);
          seenOnChain = coins === "here";
          foreign = coins === "foreign";
        }
        return {
          networkOk: net === NETWORK_ID[network] && !foreign,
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
    // Wallets without a collateral set throw or answer undefined (Eternl, Lace): pick one ourselves.
    getCollateral: async () =>
      ((await wallet.getCollateral().catch(() => undefined)) ?? [])[0] ??
      pickCollateral(await wallet.getUtxos()),
    signTx: async (tx) => {
      try {
        // Partial sign: the stake-script certificates are witnessed by the script; without it Lace refuses to sign.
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

export async function cip30Adapters(
  network: Network,
  load: () => Promise<Cip30Module> = loadMeshWallet,
  probe?: ChainProbe,
): Promise<WalletAdapter[]> {
  const mod = await load();
  const installed = await mod.BrowserWallet.getAvailableWallets();
  return installed.map((w) => ({
    id: w.id,
    name: w.name,
    icon: w.icon,
    kind: "cip30",
    connect: () => connectCip30(mod, w.id, w.name, network, probe),
    isEnabled: isEnabledFor(w.id),
  }));
}
