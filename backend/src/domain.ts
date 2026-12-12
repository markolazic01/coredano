// The SDK shapes the backend consumes (INTERFACES.md section 3.1). Built against the frozen
// interface, never against the SDK's source (AGENTS.md rule 2).

export type Network = "devnet" | "preview" | "preprod";
export type Hex = string;
export type Unit = string;

export interface UtxoRef {
  txHash: Hex;
  outputIndex: number;
}
export interface AssetId {
  policyId: Hex;
  assetName: Hex;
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

export type ActiveDatum = Extract<PositionDatum, { state: "active" }>;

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

export interface PriceRecord {
  num: bigint;
  den: bigint;
  asOf: number;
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

// --- JSON with bigints (SQLite stores the last decoded Position as text) ---

const BIG = "__bigint";

/** JSON.stringify that keeps bigints: `{ "__bigint": "123" }`. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === "bigint" ? { [BIG]: v.toString() } : v,
  );
}

/** The inverse of `toJson`. */
export function fromJson(text: string): unknown {
  return JSON.parse(text, (_key, v: unknown) => {
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      const tagged = (v as Record<string, unknown>)[BIG];
      if (typeof tagged === "string" && Object.keys(v).length === 1) return BigInt(tagged);
    }
    return v;
  }) as unknown;
}
