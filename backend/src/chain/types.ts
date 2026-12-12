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

/** Where and when a transaction landed. */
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
  /** bech32 `pool1...`, null when not delegated. */
  pool: string | null;
  /** "abstain" | "no-confidence" | `drep1...`, null when not delegated or unknown. */
  drep: string | null;
  withdrawable: bigint;
}

export interface Withdrawal {
  txHash: string;
  lovelace: bigint;
}

/** A certificate that changed an account's pool or vote, with the transaction that carried it. */
export interface DelegationChange {
  txHash: string;
  /** bech32 pool id for a pool delegation, the drep string for a vote delegation. */
  target: string;
}

export interface PoolInfo {
  /** bech32 `pool1...`. */
  id: string;
  hex: string;
  ticker: string | null;
}

/** Every chain read the backend makes. Tests substitute recorded fixtures. */
export interface ChainReader {
  tip(): Promise<Block>;
  blockAt(height: number): Promise<Block | null>;
  /**
   * Every UTxO whose payment credential is the script, whatever its stake part. `stakes` are the
   * position stake credentials seen so far, for indexers that can only be asked by address.
   */
  scriptUtxos(scriptHash: string, stakes: Credential[]): Promise<ChainUtxo[]>;
  /** The UTxOs at `address` holding `unit` (Settings and the price record, found by NFT). */
  utxosWith(address: string, unit: string): Promise<ChainUtxo[]>;
  txPoint(txHash: string): Promise<TxPoint>;
  /** The transaction that spent `ref`, or null while it is unspent or its spender not yet known. */
  spentBy(ref: UtxoRef, scriptHash: string): Promise<TxPoint | null>;
  /** A transaction's inputs and outputs: how the indexer walks a position's history. */
  txUtxos(txHash: string): Promise<TxUtxos>;
  /**
   * Stake credentials of the script outputs in transactions newer than `after` (a tx hash
   * cursor, null for all history), for indexers that are asked by address (IDX-1). Returns the
   * new cursor. A reader that can query the script credential returns no stakes.
   */
  scriptStakes(
    scriptHash: string,
    after: string | null,
  ): Promise<{ stakes: Credential[]; cursor: string | null }>;
  /** The addresses holding a token (an NFT has at most one). */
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
  /** Network-wide rewards and active stake for the last `epochs` epochs. */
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
