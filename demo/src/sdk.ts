// The one seam between the demo and the SDK (`coredano-off-chain`, stream 1c). The demo codes
// against the frozen API of INTERFACES.md section 3 (declared below, the subset it uses) and
// binds it at run time, so the demo's own checks never depend on the SDK being built, and a
// missing or renamed function is one clear error instead of a crash mid-seed.
// Tests: sdk.test.ts, ids DM-SDK-*.
import type { IFetcher, UTxO } from "@meshsdk/core";

import type { Deployment } from "./deployments.js";

export type Hex = string;
export type EndOfTerm =
  { kind: "payBack" } | { kind: "keepLending"; until: number } | { kind: "renewable" };
export interface LoanTerms {
  principal: { policyId: Hex; assetName: Hex };
  principalAmount: bigint;
  ratioBps: number;
  minCollateralLovelace: bigint;
  termMs: number;
  end: EndOfTerm;
  rewardsTo: string | null;
  proceedsTo: string | null;
}
export interface PriceRecord {
  num: bigint;
  den: bigint;
  asOf: number;
}
export type DRep = { alwaysAbstain: null } | { alwaysNoConfidence: null } | { dRepId: string };

export interface Ctx {
  deployment: Deployment;
  fetcher: IFetcher;
  network: "devnet";
}
export interface WalletInput {
  walletAddress: string;
  walletUtxos: UTxO[];
  collateralUtxo: UTxO;
}
export interface BuiltTx {
  cbor: Hex;
  positionId: Hex;
  validFrom: number | null;
  validTo: number | null;
}
type Build<X> = (ctx: Ctx, w: WalletInput & X) => Promise<BuiltTx>;

/** The SDK functions the demo and the e2e fixtures call (INTERFACES.md 3.3, 3.4, 3.6). */
export interface Sdk {
  buildCreate: Build<{ terms: LoanTerms; expiresAt: number; pool: string; lenderTokenTo?: string }>;
  buildTake: Build<{
    positionId: Hex;
    drep?: DRep | null;
    principalTo?: string;
    borrowerTokenTo?: string;
  }>;
  buildRepay: Build<{ positionId: Hex; collateralTo?: string }>;
  buildClaimDefault: Build<{ positionId: Hex }>;
  buildGiveNotice: Build<{ positionId: Hex; as: "lender" | "borrower" }>;
  buildSetPayouts: Build<{ positionId: Hex; rewardsTo: string | null; proceedsTo: string | null }>;
  buildClose: Build<{ positionId: Hex; to?: string }>;
  buildTransfer: Build<{ unit: string; to: string }>;
  buildProposePrice: Build<{ record: PriceRecord; signers: Hex[] }>;
  buildApplyPrice: Build<{ signers: Hex[] }>;
  lenderTokenName: (id: Hex) => Hex;
  faucet: (
    deployment: Deployment,
    address: string,
    amounts: { usdc: bigint; lovelace?: bigint },
  ) => Promise<string>;
}

export const SDK_FUNCTIONS: readonly (keyof Sdk)[] = [
  "buildCreate",
  "buildTake",
  "buildRepay",
  "buildClaimDefault",
  "buildGiveNotice",
  "buildSetPayouts",
  "buildClose",
  "buildTransfer",
  "buildProposePrice",
  "buildApplyPrice",
  "lenderTokenName",
  "faucet",
];

export class SdkMissing extends Error {
  override name = "SdkMissing";
}

/** Binds the SDK from its loaded entry points; names every missing function (DM-SDK-01). */
export function bindSdk(modules: readonly unknown[]): Sdk {
  const merged: Record<string, unknown> = {};
  for (const m of modules) {
    if (typeof m === "object" && m !== null) Object.assign(merged, m);
  }
  const missing = SDK_FUNCTIONS.filter((name) => typeof merged[name] !== "function");
  if (missing.length > 0) {
    throw new SdkMissing(
      `the v1 SDK is not built or lacks ${missing.join(", ")} (INTERFACES.md section 3): run \`just -f off-chain/Justfile build\``,
    );
  }
  return merged as unknown as Sdk;
}

/** Loads `coredano-off-chain` and its Node entry at run time. */
export async function loadSdk(): Promise<Sdk> {
  // Specifiers in variables keep TypeScript from resolving the SDK's (maybe unbuilt) types.
  const entries = ["coredano-off-chain", "coredano-off-chain/node"];
  const modules: unknown[] = [];
  for (const entry of entries) {
    try {
      modules.push(await import(entry));
    } catch (err) {
      throw new SdkMissing(
        `cannot load ${entry} (${err instanceof Error ? err.message : String(err)}): run \`just -f off-chain/Justfile build\``,
      );
    }
  }
  return bindSdk(modules);
}
