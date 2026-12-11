// The SDK's transaction builders (INTERFACES.md section 3), as the app sees them.
// Injected: mocks until integration (E1), then an adapter over the real SDK
// that maps these views to its `Position` and `YieldLoanContext`.
import type { UTxO } from "@meshsdk/common";
import type { LoanView, OfferView } from "../api/schemas";

export interface WalletInputs {
  address: string;
  stakeAddress: string | undefined;
  utxos: UTxO[];
  collateral: UTxO;
}

/** Offer terms the lender picks; lender address, stake and principal asset come from the wallet and config. */
export interface NewOfferTerms {
  principalAmount: bigint;
  repayAmount: bigint;
  collateralLovelace: bigint;
  durationMs: number;
}

export interface TxBuilders {
  createOffer: (
    w: WalletInputs,
    a: { terms: NewOfferTerms; expiresAt: number },
  ) => Promise<string>;
  cancelOffer: (w: WalletInputs, a: { offer: OfferView }) => Promise<string>;
  acceptOffer: (
    w: WalletInputs,
    a: { offer: OfferView; maxFee: bigint },
  ) => Promise<string>;
  repay: (w: WalletInputs, a: { loan: LoanView }) => Promise<string>;
  claimDefault: (w: WalletInputs, a: { loan: LoanView }) => Promise<string>;
}

export type TxBuilderName = keyof TxBuilders;

/** Stand-in builders: each returns a recognisable fake CBOR string. */
export function mockTxBuilders(): TxBuilders {
  const fake = (name: TxBuilderName) => () =>
    Promise.resolve(
      `84a4${Array.from(name, (c) => c.charCodeAt(0).toString(16)).join("")}`,
    );
  return {
    createOffer: fake("createOffer"),
    cancelOffer: fake("cancelOffer"),
    acceptOffer: fake("acceptOffer"),
    repay: fake("repay"),
    claimDefault: fake("claimDefault"),
  };
}
