// Shapes shared with the backend and the frontend: docs/stage1/INTERFACES.md,
// sections 2 and 3. Amounts are bigint, times are POSIX milliseconds.
import type { IEvaluator, IFetcher, NetworkConfig } from "@meshsdk/core";

export type Network = "devnet" | "preprod";

export interface Credential {
  type: "key" | "script";
  hash: string;
}

export interface AssetId {
  policyId: string;
  assetName: string;
}

export interface UtxoRef {
  txHash: string;
  outputIndex: number;
}

export interface LoanTerms {
  lenderAddress: string;
  lenderStake: Credential;
  principal: AssetId;
  principalAmount: bigint;
  repayAmount: bigint;
  collateralLovelace: bigint;
  durationMs: number;
}

export type Position =
  | { kind: "offer"; name: string; utxo: UtxoRef; terms: LoanTerms; expiresAt: number }
  | {
      kind: "active";
      name: string;
      utxo: UtxoRef;
      terms: LoanTerms;
      borrowerAddress: string;
      reserveLovelace: bigint;
      repayFrom: number;
      defaultFrom: number;
    };

/** The protocol parameters as the deployment file states them. */
export interface DeploymentParams {
  minDurationMs: number;
  maxDurationMs: number;
  repayWindowMs: number;
  graceMs: number;
  feeFixedPpm: number;
  feePerYearPpm: number;
  minPrincipal: number;
  /** Widest accept validity range. An offer can be filled only while `now + maxValidityMs <= expiresAt`. */
  maxValidityMs?: number;
}

export interface Deployment {
  network: Network;
  deployedAt: string;
  yieldloan: { scriptHash: string; address: string; referenceScript: UtxoRef };
  settings: { policyId: string; tokenName: string; utxo: UtxoRef };
  principal: AssetId & { ticker: string; decimals: number };
  params: DeploymentParams;
}

export interface YieldLoanContext {
  deployment: Deployment;
  fetcher: IFetcher;
  evaluator?: IEvaluator;
  network: Network;
  /** The slot clock. Optional: preprod's is known, a devnet's is read through the fetcher. */
  networkConfig?: NetworkConfig;
  /** The node's forecast horizon (3k/f slots), in ms. Optional: read like the clock. */
  horizonMs?: number;
}
