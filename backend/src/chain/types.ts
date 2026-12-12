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

export interface EpochStake {
  epoch: number;
  rewards: bigint;
  activeStake: bigint;
}

export interface EpochReward {
  epoch: number;
  lovelace: bigint;
}

/** Every chain read the backend makes. Tests substitute recorded fixtures. */
export interface ChainReader {
  tip(): Promise<Block>;
  blockAt(height: number): Promise<Block | null>;
  /**
   * Every UTxO whose payment credential is the script, whatever its stake part. `stakes` are the
   * lender stake credentials seen so far, for indexers that can only be asked by address.
   */
  scriptUtxos(scriptHash: string, stakes: Credential[]): Promise<ChainUtxo[]>;
  txPoint(txHash: string): Promise<TxPoint>;
  /** The transaction that spent `ref`, or null while it is unspent or its spender not yet known. */
  spentBy(ref: UtxoRef, scriptHash: string): Promise<TxPoint | null>;
  /** A transaction's outputs, spent or not: how the indexer follows a position it missed. */
  txOutputs(txHash: string): Promise<ChainUtxo[]>;
  /**
   * Lender stake credentials of the script outputs in transactions newer than `after` (a tx hash
   * cursor, null for all history), for indexers that are asked by address (IDX-1). Returns the
   * new cursor. A reader that can query the script credential returns no stakes.
   */
  scriptStakes(
    scriptHash: string,
    after: string | null,
  ): Promise<{ stakes: Credential[]; cursor: string | null }>;
  /** Network-wide rewards and active stake for the last `epochs` epochs. */
  epochStakes(epochs: number): Promise<EpochStake[]>;
  accountRewards(stakeAddress: string): Promise<EpochReward[]>;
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
