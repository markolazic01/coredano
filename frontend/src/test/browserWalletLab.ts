// Fast unit layer of the wallet lab: a scripted MeshJS BrowserWallet (decoded UTxOs, not raw CIP-30 CBOR;
// the raw CIP-30 wallet is demo/wallet-lab/). Configurable per test: holdings, network, collateral, sign/lock behaviour and wallet quirks (Lace, Eternl).
import type { UTxO } from "@meshsdk/common";
import type { BrowserWalletLike, Cip30Module } from "../lib/wallet/cip30";

export interface Holding {
  unit: string;
  quantity: bigint;
}

/** A wallet's coins: each inner list is one UTxO. */
export const PROFILES = {
  rich: [[ada(900)], [ada(20)], [ada(5), tok("usdc", 5_000_000_000n)]],
  adaOnly: [[ada(300)], [ada(10)]],
  usdcOnly: [[ada(1.5), tok("usdc", 1_000_000_000n)]],
  dust: [[ada(1)], [ada(0.9)]],
  noCollateral: [[ada(4.9)], [ada(50), tok("usdc", 1n)]],
  manySmall: Array.from({ length: 40 }, () => [ada(2)]),
  manyPositions: [
    [ada(100)],
    [ada(2), tok("pos1"), tok("pos2"), tok("pos3")],
    [ada(2), tok("pos4")],
  ],
  empty: [],
} satisfies Record<string, Holding[][]>;
export type Profile = keyof typeof PROFILES;

export type SignMode =
  "approve" | "refuse" | "error" | "account-changed" | "hang";
export type CollateralMode = "set" | "empty" | "throws" | "undefined";

export interface LabConfig {
  profile: Profile;
  networkId: number;
  sign: SignMode;
  collateral: CollateralMode;
  locked: boolean;
  /** Eternl-like: getUtxos keeps returning the coins from before the last sign */
  staleUtxos: boolean;
  address: string;
  /** the unit the profiles' tUSDC holdings carry (the app's principal unit in screen tests) */
  usdcUnit: string;
}

function ada(n: number): Holding {
  return { unit: "lovelace", quantity: BigInt(Math.round(n * 1_000_000)) };
}
function tok(name: string, q = 1n): Holding {
  return { unit: `policy${name}`, quantity: q };
}

export function utxosOf(
  profile: Profile,
  tag = "a",
  usdcUnit = "policyusdc",
): UTxO[] {
  return (PROFILES[profile] as Holding[][]).map((hs, i) => ({
    input: { txHash: `${tag}${String(i).padStart(63, "0")}`, outputIndex: 0 },
    output: {
      address: "addr_test1lab",
      amount: hs.map((h) => ({
        unit: h.unit === "policyusdc" ? usdcUnit : h.unit,
        quantity: h.quantity.toString(),
      })),
    },
  }));
}

/** CIP-30 errors carry `{ code, info }`; an Error subclass keeps lint and stack traces. */
class Cip30Error extends Error {
  constructor(
    readonly code: number,
    readonly info: string,
  ) {
    super(info);
  }
}
const lockedError = new Cip30Error(-3, "wallet locked");

/** A scripted wallet; `set` changes its behaviour mid-test (account switch, lock, network change). */
export function labWallet(init: Partial<LabConfig> = {}) {
  const cfg: LabConfig = {
    profile: "rich",
    networkId: 0,
    sign: "approve",
    collateral: "set",
    locked: false,
    staleUtxos: false,
    address: "addr_test1lab",
    usdcUnit: "policyusdc",
    ...init,
  };
  let snapshot: UTxO[] | null = null;
  const calls = { signTx: 0 };
  const guard = <T>(f: () => T): Promise<T> =>
    cfg.locked ? Promise.reject(lockedError) : Promise.resolve().then(f);
  const wallet: BrowserWalletLike = {
    getChangeAddress: () => guard(() => cfg.address),
    getRewardAddresses: () =>
      guard(() => [cfg.address.replace("addr", "stake")]),
    getNetworkId: () => guard(() => cfg.networkId),
    getUtxos: () =>
      guard(() => snapshot ?? utxosOf(cfg.profile, "a", cfg.usdcUnit)),
    getCollateral: () =>
      guard(() => {
        if (cfg.collateral === "throws")
          throw new Cip30Error(-2, "no collateral set");
        if (cfg.collateral === "undefined")
          return undefined as unknown as UTxO[];
        if (cfg.collateral === "empty") return [];
        return utxosOf(cfg.profile, "a", cfg.usdcUnit)
          .filter(
            (u) =>
              u.output.amount.length === 1 &&
              BigInt(u.output.amount[0]?.quantity ?? 0) >= 5_000_000n,
          )
          .slice(0, 1);
      }),
    signTx: (tx) => {
      calls.signTx++;
      if (cfg.staleUtxos) snapshot = utxosOf(cfg.profile, "a", cfg.usdcUnit);
      if (cfg.locked) return Promise.reject(lockedError);
      switch (cfg.sign) {
        case "approve":
          return Promise.resolve(`${tx}signed`);
        case "refuse":
          return Promise.reject(new Cip30Error(2, "user declined sign tx"));
        case "error":
          return Promise.reject(new Cip30Error(1, "proof generation failed"));
        case "account-changed":
          return Promise.reject(new Cip30Error(-4, "account changed"));
        case "hang":
          return new Promise<string>(() => undefined);
      }
    },
  };
  return {
    wallet,
    calls,
    set: (patch: Partial<LabConfig>) => Object.assign(cfg, patch),
  };
}

/** Several named wallets at once, as `window.cardano` would list them. */
export function labModule(wallets: Record<string, BrowserWalletLike>) {
  const mod: Cip30Module = {
    BrowserWallet: {
      getAvailableWallets: () =>
        Promise.resolve(
          Object.keys(wallets).map((id) => ({ id, name: id, icon: "data:," })),
        ),
      enable: (id) => {
        const w = wallets[id];
        return w
          ? Promise.resolve(w)
          : Promise.reject(new Cip30Error(-3, "refused"));
      },
    },
  };
  return () => Promise.resolve(mod);
}
