// The SDK's transaction builders (docs/v1/INTERFACES.md section 3.4), as the
// app sees them. Injected: `sdkTxBuilders` (./sdk.ts) at runtime,
// `mockTxBuilders` in tests and `just dev-mock`.
import type { UTxO } from "@meshsdk/common";
import type { EndOfTerm } from "../api/schemas";

export interface WalletInputs {
  address: string;
  stakeAddress: string | undefined;
  utxos: UTxO[];
  collateral: UTxO;
}

/** INTERFACES.md 3.4: what every builder returns. */
export interface BuiltTx {
  cbor: string;
  positionId: string;
  validFrom: number | null;
  validTo: number | null;
}

/** INTERFACES.md 3.1, `DRep`, in the app's words. */
export type DRepChoice =
  { kind: "abstain" } | { kind: "noConfidence" } | { kind: "drep"; id: string };

/** The terms a lender picks; the principal asset comes from the deployment. */
export interface NewTerms {
  principalAmount: bigint;
  ratioBps: number;
  minCollateralLovelace: bigint;
  termMs: number;
  end: EndOfTerm;
  rewardsTo: string | null;
  proceedsTo: string | null;
}

interface ById {
  positionId: string;
}

export interface TxBuilders {
  create: (
    w: WalletInputs,
    a: { terms: NewTerms; expiresAt: number; pool: string },
  ) => Promise<BuiltTx>;
  take: (
    w: WalletInputs,
    a: ById & { drep: DRepChoice | null },
  ) => Promise<BuiltTx>;
  repay: (w: WalletInputs, a: ById) => Promise<BuiltTx>;
  claim: (w: WalletInputs, a: ById) => Promise<BuiltTx>;
  giveNotice: (
    w: WalletInputs,
    a: ById & { as: "lender" | "borrower" },
  ) => Promise<BuiltTx>;
  setPayouts: (
    w: WalletInputs,
    a: ById & { rewardsTo: string | null; proceedsTo: string | null },
  ) => Promise<BuiltTx>;
  close: (w: WalletInputs, a: ById) => Promise<BuiltTx>;
  withdraw: (w: WalletInputs, a: ById) => Promise<BuiltTx>;
  changePool: (w: WalletInputs, a: ById & { pool: string }) => Promise<BuiltTx>;
  changeVote: (
    w: WalletInputs,
    a: ById & { drep: DRepChoice },
  ) => Promise<BuiltTx>;
  transfer: (
    w: WalletInputs,
    a: ById & { unit: string; to: string },
  ) => Promise<BuiltTx>;
}

export type TxBuilderName = keyof TxBuilders;

/** Stand-in builders: each returns a recognisable fake CBOR string. */
export function mockTxBuilders(newPositionId = "00".repeat(28)): TxBuilders {
  const fake =
    (name: TxBuilderName) =>
    (_w: WalletInputs, a: object): Promise<BuiltTx> =>
      Promise.resolve({
        cbor: `84a4${Array.from(name, (c) => c.charCodeAt(0).toString(16)).join("")}`,
        positionId:
          "positionId" in a && typeof a.positionId === "string"
            ? a.positionId
            : newPositionId,
        validFrom: null,
        validTo: null,
      });
  return {
    create: fake("create"),
    take: fake("take"),
    repay: fake("repay"),
    claim: fake("claim"),
    giveNotice: fake("giveNotice"),
    setPayouts: fake("setPayouts"),
    close: fake("close"),
    withdraw: fake("withdraw"),
    changePool: fake("changePool"),
    changeVote: fake("changeVote"),
    transfer: fake("transfer"),
  };
}
