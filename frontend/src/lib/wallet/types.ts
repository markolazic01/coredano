import type { UTxO } from "@meshsdk/common";

export type WalletKind = "cip30" | "demo";

/** One entry in the wallet picker. Connecting may prompt the user. */
export interface WalletAdapter {
  id: string;
  name: string;
  icon?: string;
  kind: WalletKind;
  connect: () => Promise<ConnectedWallet>;
  /** true when the site is already authorised, so a reload can reconnect silently (TX-5) */
  isEnabled?: () => Promise<boolean>;
}

/** What the app needs from a connected wallet, whatever its kind. */
export interface ConnectedWallet {
  id: string;
  name: string;
  kind: WalletKind;
  /** bech32 change address */
  address: string;
  /** bech32 stake address, if the wallet has one */
  stakeAddress: string | undefined;
  getUtxos: () => Promise<UTxO[]>;
  /** a pure-ADA input for script transactions (docs/stage1/CARDANO.md) */
  getCollateral: () => Promise<UTxO | undefined>;
  /** returns the whole signed transaction, ready to submit */
  signTx: (unsignedTx: string) => Promise<string>;
  /**
   * Re-reads the account from the extension (WAL-1/WAL-2): the current change
   * address and whether the network is right. Throws WalletError("locked") when
   * the wallet no longer answers. Absent for wallets that cannot change (demo).
   */
  check?: () => Promise<WalletCheck>;
}

export interface WalletCheck {
  address: string;
  stakeAddress: string | undefined;
  networkOk: boolean;
}

export type WalletErrorCode =
  | "not-installed"
  | "refused"
  | "wrong-network"
  | "sign-declined"
  | "account-changed"
  | "locked"
  | "timeout"
  | "no-collateral"
  | "unknown";

export class WalletError extends Error {
  constructor(
    readonly code: WalletErrorCode,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

const MIN_COLLATERAL = 5_000_000n;

/** The first ADA-only UTxO big enough to be collateral, if the wallet set none. */
export function pickCollateral(utxos: UTxO[]): UTxO | undefined {
  return utxos.find((u) => {
    const [only, ...rest] = u.output.amount;
    return (
      rest.length === 0 &&
      only?.unit === "lovelace" &&
      BigInt(only.quantity) >= MIN_COLLATERAL
    );
  });
}
