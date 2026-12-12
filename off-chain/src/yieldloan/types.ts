// The SDK's public shapes: docs/v1/INTERFACES.md section 3.1 (and section 2 for
// the deployment file). Amounts are bigint, times are POSIX milliseconds,
// hashes are lowercase hex, addresses are bech32.
import type { IEvaluator, IFetcher, NetworkInput } from "@meshsdk/core";

export type Network = "devnet" | "preview" | "preprod";
export type Hex = string;
/** policyId + assetName, hex. */
export type Unit = string;

export interface UtxoRef {
  txHash: Hex;
  outputIndex: number;
}

export interface AssetId {
  policyId: Hex;
  assetName: Hex;
}

export interface Credential {
  type: "key" | "script";
  hash: Hex;
}

export type EndOfTerm =
  { kind: "payBack" } | { kind: "keepLending"; until: number } | { kind: "renewable" };

export interface LoanTerms {
  principal: AssetId;
  principalAmount: bigint;
  ratioBps: number;
  minCollateralLovelace: bigint;
  termMs: number;
  end: EndOfTerm;
  rewardsTo: string | null;
  proceedsTo: string | null;
}

export interface LoanClock {
  repayWindowMs: number;
  graceMs: number;
  noticeMs: number;
}

export type Holding = "nothing" | "proceeds" | "collateral";

export type PositionDatum =
  | { state: "offer"; terms: LoanTerms; cycle: number; expiresAt: number }
  | {
      state: "active";
      terms: LoanTerms;
      cycle: number;
      collateralLovelace: bigint;
      openedAt: number;
      due: number | null;
      clock: LoanClock;
    }
  | { state: "ended"; terms: LoanTerms; cycle: number; holds: Holding };

export type OfferDatum = Extract<PositionDatum, { state: "offer" }>;
export type ActiveDatum = Extract<PositionDatum, { state: "active" }>;
export type EndedDatum = Extract<PositionDatum, { state: "ended" }>;

export interface Fraction {
  num: bigint;
  den: bigint;
}

export interface ProtocolSettings {
  version: number;
  principal: AssetId;
  minPrincipal: bigint;
  minDurationMs: number;
  maxDurationMs: number;
  feeFixedPpm: number;
  feePerYearPpm: number;
  repayWindowMs: number;
  graceMs: number;
  maxValidityMs: number;
  treasuryAddress: string;
  paused: boolean;
  minRatioBps: number;
  maxRatioBps: number;
  priceNft: AssetId;
  maxPriceAgeMs: number;
  minPrice: Fraction;
  maxPrice: Fraction;
  noticeMs: number;
  treasuryShareBps: number;
}

/** 1 ADA = num / den smallest units of the principal, observed at `asOf`. */
export interface PriceRecord {
  num: bigint;
  den: bigint;
  asOf: number;
}

export interface StakeTemplate {
  prefix: Hex;
  middle: Hex;
  suffix: Hex;
}

/** A position as read from its live UTxO. */
export interface Position {
  id: Hex;
  utxo: UtxoRef;
  address: string;
  datum: PositionDatum;
  lovelace: bigint;
  principalHeld: bigint;
  reserveLovelace: bigint;
  /** borrower: the current cycle's, Active only. */
  units: { state: Unit; lender: Unit; borrower: Unit | null };
  stake: { scriptHash: Hex; rewardAddress: string };
}

export type Phase =
  | "waiting"
  | "expired"
  | "running"
  | "before-window"
  | "repay-window"
  | "grace"
  | "claimable"
  | "ended"
  | "closed";

export type ActionId =
  | "take"
  | "repay"
  | "claim"
  | "giveNotice"
  | "setPayouts"
  | "close"
  | "withdraw"
  | "changePool"
  | "changeVote"
  | "transfer";

export type DRep = { alwaysAbstain: null } | { alwaysNoConfidence: null } | { dRepId: string };

/** The blueprint's shape, as far as the SDK reads it (`blueprint/plutus.json`). */
export interface Blueprint {
  validators: { title: string; compiledCode: string; hash?: string }[];
}

/** `deployments/<network>.json` params: what was deployed; the live values are the Settings datum. */
export interface DeploymentParams {
  minPrincipal: string;
  minDurationMs: number;
  maxDurationMs: number;
  feeFixedPpm: number;
  feePerYearPpm: number;
  repayWindowMs: number;
  graceMs: number;
  maxValidityMs: number;
  minRatioBps: number;
  maxRatioBps: number;
  maxPriceAgeMs: number;
  minPrice: { num: string; den: string };
  maxPrice: { num: string; den: string };
  noticeMs: number;
  treasuryShareBps: number;
}

/** `deployments/<network>.json` (INTERFACES.md section 2). */
export interface Deployment {
  version: 1;
  network: Network;
  deployedAt: string;
  dayMs: number;
  loan: { scriptHash: Hex; policyId: Hex; address: string; referenceScript: UtxoRef };
  stake: { template: StakeTemplate };
  settings: {
    scriptHash: Hex;
    address: string;
    policyId: Hex;
    tokenName: Hex;
    /** Additive (status/sdk.md, interface requests): where the Settings script is published. */
    referenceScript?: UtxoRef;
    /** Additive (IR-3): the apply delay; absent in older files, where it equals the price's. */
    applyDelayMs?: number;
  };
  price: {
    scriptHash: Hex;
    address: string;
    policyId: Hex;
    tokenName: Hex;
    applyDelayMs: number;
    /** Additive (status/sdk.md, interface requests): propose and apply spend through it. */
    referenceScript?: UtxoRef;
  };
  admin: AdminScript;
  /**
   * The price record's own admin (external review 2, item 2): an M-of-N admin script with other
   * members than `admin`, so the key that publishes prices cannot change Settings. Absent in
   * deployments made before it: the protocol admin then governs the price record too.
   */
  priceAdmin?: AdminScript;
  principal: AssetId & { ticker: string; decimals: number };
  treasury: string;
  params: DeploymentParams;
}

/** An M-of-N admin script behind a zero-withdrawal credential (`validators/admin.ak`). */
export interface AdminScript {
  scriptHash: Hex;
  rewardAddress: string;
  members: Hex[];
  threshold: number;
  referenceScript: UtxoRef;
}

/** What every chain read and builder takes (INTERFACES.md section 3.3). */
export interface Ctx {
  deployment: Deployment;
  fetcher: IFetcher;
  /**
   * Works out execution units. Left out: MeshJS's local evaluator. `null`: no evaluation; every
   * redeemer carries `DECLARED_BUDGET`, so the node itself judges the scripts (the vote trial's
   * method, and how unit tests build against the stub blueprint).
   */
  evaluator?: IEvaluator | null;
  network: Network;
  /** The clock; `Date.now` when left out. */
  now?: () => number;
  /** The slot clock; read from the chain for a devnet when left out. */
  networkConfig?: NetworkInput;
  /** The node's forecast horizon (3k/f slots) in ms; known per network when left out. */
  horizonMs?: number;
}
