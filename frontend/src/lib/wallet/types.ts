import type { UTxO } from "@meshsdk/common";

export type WalletKind = "cip30" | "demo";

/** One entry in the wallet picker. Connecting may prompt the user. */
export interface WalletAdapter {
  id: string;
  name: string;
  icon?: string;
  kind: WalletKind;
  connect: () => Promise<ConnectedWallet>;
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
}

export type WalletErrorCode =
  "not-installed" | "refused" | "wrong-network" | "sign-declined" | "unknown";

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

export function lovelaceOf(utxos: UTxO[]): bigint {
  return utxos
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
}
