import type { Credential } from "../cardano/address.js";
export interface Block {
  height: number;
  hash: string;
  slot: number;
  /** POSIX ms. */
  time: number;
}

export interface UtxoRef {
  txHash: string;
  outputIndex: number;
}

export interface TxPoint {
  txHash: string;
  slot: number;
  time: number;
}

/** The MeshJS `UTxO` shape, which the SDK's `decodePosition` takes. */
export interface ChainUtxo {
  input: UtxoRef;
  output: {
    address: string;
    amount: { unit: string; quantity: string }[];
    dataHash?: string;
    plutusData?: string;
    scriptHash?: string;
  };
}

/** A transaction's spent inputs (reference and collateral inputs left out) and its outputs. */
export interface TxUtxos {
  inputs: ChainUtxo[];
  outputs: ChainUtxo[];
}

export interface EpochStake {
  epoch: number;
  rewards: bigint;
  activeStake: bigint;
}

export interface EpochReward {
  epoch: number;
  lovelace: bigint;
}

/** A stake account as the provider reports it. `registered` is null when it can't say. */
export interface StakeAccount {
  registered: boolean | null;
  pool: string | null;
  /** "abstain" | "no-confidence" | `drep1...`, null when not delegated or unknown. */
  drep: string | null;
  withdrawable: bigint;
}

export interface Withdrawal {
  txHash: string;
  lovelace: bigint;
}

export interface DelegationChange {
  txHash: string;
  /** bech32 pool id for a pool delegation, the drep string for a vote delegation. */
  target: string;
}

export interface PoolInfo {
  id: string;
  hex: string;
  ticker: string | null;
}

export interface ChainReader {
  tip(): Promise<Block>;
  blockAt(height: number): Promise<Block | null>;
  /** UTxOs with the script payment credential; `stakes` serve indexers queried by address. */
  scriptUtxos(scriptHash: string, stakes: Credential[]): Promise<ChainUtxo[]>;
  /** The UTxOs at `address` holding `unit` (Settings and the price record, found by NFT). */
  utxosWith(address: string, unit: string): Promise<ChainUtxo[]>;
  txPoint(txHash: string): Promise<TxPoint>;
  /** The transaction that spent `ref`, or null while it is unspent or its spender not yet known. */
  spentBy(ref: UtxoRef, scriptHash: string): Promise<TxPoint | null>;
  txUtxos(txHash: string): Promise<TxUtxos>;
  /** Stake credentials of script outputs newer than cursor `after` (IDX-1); returns the new cursor. */
  scriptStakes(
    scriptHash: string,
    after: string | null,
  ): Promise<{ stakes: Credential[]; cursor: string | null }>;
  holdersOf(unit: string): Promise<{ address: string; quantity: bigint }[]>;
  /** The stake account, null when the provider does not know it. */
  stakeAccount(rewardAddress: string): Promise<StakeAccount | null>;
  accountRewards(rewardAddress: string): Promise<EpochReward[]>;
  accountWithdrawals(rewardAddress: string): Promise<Withdrawal[]>;
  /** Pool delegations, oldest first; empty when the provider has no such history. */
  accountPoolChanges(rewardAddress: string): Promise<DelegationChange[]>;
  /** Vote delegations, oldest first; empty when the provider has no such history. */
  accountVoteChanges(rewardAddress: string): Promise<DelegationChange[]>;
  pools(): Promise<PoolInfo[]>;
  epochStakes(epochs: number): Promise<EpochStake[]>;
  submitTx(cborHex: string): Promise<string>;
}

export class ChainError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ChainError";
  }
}
