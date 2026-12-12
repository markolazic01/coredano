import { bech32 } from "@scure/base";
import type { Credential } from "../src/cardano/address.js";
import type {
  Block,
  ChainReader,
  ChainUtxo,
  EpochReward,
  EpochStake,
  TxPoint,
  UtxoRef,
} from "../src/chain/types.js";
import type { Deployment } from "../src/deployment.js";
import type { LoanTerms, Position } from "../src/sdk.js";

export const h = (byte: string, bytes: number) => byte.repeat(bytes);

/** A CIP-19 test-network base address (key payment, key stake) from two one-byte seeds. */
export function baseAddress(pay: string, stake: string): string {
  const bytes = Buffer.from(`00${h(pay, 28)}${h(stake, 28)}`, "hex");
  return bech32.encode("addr_test", bech32.toWords(bytes), 200);
}

export const SCRIPT_HASH = h("5c", 28);

export const deployment: Deployment = {
  network: "devnet",
  deployedAt: "2026-12-11T18:00:00Z",
  yieldloan: {
    scriptHash: SCRIPT_HASH,
    address: "addr_test1wpfake",
    referenceScript: { txHash: h("01", 32), outputIndex: 0 },
  },
  settings: { policyId: h("02", 28), tokenName: "", utxo: { txHash: h("03", 32), outputIndex: 0 } },
  principal: { policyId: h("aa", 28), assetName: "74555344", ticker: "tUSDC", decimals: 6 },
  params: {
    minDurationMs: 60000,
    maxDurationMs: 31536000000,
    repayWindowMs: 60000,
    graceMs: 60000,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    minPrincipal: 1000000,
  },
};

export const LENDER = baseAddress("11", "12");
export const BORROWER = baseAddress("21", "22");

export function terms(overrides: Partial<LoanTerms> = {}): LoanTerms {
  return {
    lenderAddress: LENDER,
    lenderStake: { type: "key", hash: h("12", 28) },
    principal: {
      policyId: deployment.principal.policyId,
      assetName: deployment.principal.assetName,
    },
    principalAmount: 400_000_000n,
    repayAmount: 400_000_000n,
    collateralLovelace: 2_000_000_000n,
    durationMs: 3_600_000,
    ...overrides,
  };
}

export function offer(
  name: string,
  utxo: UtxoRef,
  overrides: Partial<LoanTerms> = {},
): Extract<Position, { kind: "offer" }> {
  return { kind: "offer", name, utxo, terms: terms(overrides), expiresAt: 2_000_000_000_000 };
}

export function active(
  name: string,
  utxo: UtxoRef,
  times: { repayFrom: number; defaultFrom: number },
): Position {
  return {
    kind: "active",
    name,
    utxo,
    terms: terms(),
    borrowerAddress: BORROWER,
    reserveLovelace: 2_000_000n,
    ...times,
  };
}

/** A chain that the test drives block by block; positions decode through `decoder`. */
export class FakeChain implements ChainReader {
  readonly blocks: Block[] = [];
  readonly utxos = new Map<string, ChainUtxo>();
  readonly positions = new Map<string, Position>();
  readonly txs = new Map<string, TxPoint>();
  readonly spent = new Map<string, TxPoint>();
  epochs: EpochStake[] = [];
  rewards = new Map<string, EpochReward[]>();
  submitted: string[] = [];
  calls: string[] = [];
  /**
   * Like Yaci Store: loans are only found at base addresses whose lender stake the caller names,
   * and `scriptStakes` lists the stakes of script outputs in transactions after a cursor.
   */
  byAddress = false;
  /** Every transaction that created a position, oldest first (the script address's history). */
  readonly history: { txHash: string; stake: Credential | null }[] = [];
  /** Tips to answer, in order, before the real tip (a chain that moves during a scan). */
  readonly tipQueue: Block[] = [];
  /** Heights for which the provider answers nothing (an unsupported by-height lookup). */
  readonly missingHeights = new Set<number>();

  addBlock(hash: string, time: number): Block {
    const height = this.blocks.length;
    const block = { height, hash, slot: height * 10, time };
    this.blocks.push(block);
    return block;
  }

  /** Replace the blocks from `height` up with a new branch. */
  fork(height: number, hashes: string[], time: number): void {
    this.blocks.length = height;
    for (const hash of hashes) this.addBlock(hash, time);
  }

  /** Puts a position on chain in a transaction at the current tip. */
  put(position: Position): void {
    const key = refKey(position.utxo);
    const tip = this.blocks.at(-1);
    this.txs.set(position.utxo.txHash, {
      txHash: position.utxo.txHash,
      slot: tip?.slot ?? 0,
      time: tip?.time ?? 0,
    });
    this.positions.set(key, position);
    this.history.push({
      txHash: position.utxo.txHash,
      stake: position.kind === "active" ? position.terms.lenderStake : null,
    });
    this.utxos.set(key, this.utxoOf(position));
  }

  utxoOf(position: Position): ChainUtxo {
    return {
      input: position.utxo,
      output: {
        address: "addr_test1script",
        amount: [
          { unit: "lovelace", quantity: "2000000" },
          { unit: SCRIPT_HASH + position.name, quantity: "1" },
        ],
        plutusData: "d87980",
      },
    };
  }

  /** Spends a UTxO in a transaction at the current tip. */
  spend(ref: UtxoRef, txHash: string): void {
    const tip = this.blocks.at(-1);
    this.utxos.delete(refKey(ref));
    this.spent.set(refKey(ref), { txHash, slot: tip?.slot ?? 0, time: tip?.time ?? 0 });
  }

  decoder = (utxo: ChainUtxo): Position | null => this.positions.get(refKey(utxo.input)) ?? null;

  tip(): Promise<Block> {
    this.calls.push("tip");
    const queued = this.tipQueue.shift();
    if (queued) return Promise.resolve(queued);
    const tip = this.blocks.at(-1);
    return tip ? Promise.resolve(tip) : Promise.reject(new Error("no blocks"));
  }
  blockAt(height: number): Promise<Block | null> {
    this.calls.push("blockAt");
    if (this.missingHeights.has(height)) return Promise.resolve(null);
    return Promise.resolve(this.blocks[height] ?? null);
  }
  scriptUtxos(_scriptHash: string, stakes: Credential[]): Promise<ChainUtxo[]> {
    this.calls.push("scriptUtxos");
    const findable = (u: ChainUtxo) => {
      const p = this.positions.get(refKey(u.input));
      if (!this.byAddress || p?.kind !== "active") return true;
      return stakes.some((s) => s.hash === p.terms.lenderStake.hash);
    };
    return Promise.resolve([...this.utxos.values()].filter(findable));
  }
  txOutputs(txHash: string): Promise<ChainUtxo[]> {
    const outputs = [...this.positions.values()].filter((p) => p.utxo.txHash === txHash);
    return Promise.resolve(outputs.map((p) => this.utxoOf(p)));
  }
  scriptStakes(
    _scriptHash: string,
    after: string | null,
  ): Promise<{ stakes: Credential[]; cursor: string | null }> {
    this.calls.push("scriptStakes");
    if (!this.byAddress) return Promise.resolve({ stakes: [], cursor: after });
    const start = after === null ? 0 : this.history.findIndex((t) => t.txHash === after) + 1;
    const fresh = this.history.slice(start);
    return Promise.resolve({
      stakes: fresh.flatMap((t) => (t.stake ? [t.stake] : [])),
      cursor: fresh.at(-1)?.txHash ?? after,
    });
  }
  txPoint(txHash: string): Promise<TxPoint> {
    const point = this.txs.get(txHash);
    return point ? Promise.resolve(point) : Promise.reject(new Error(`unknown tx ${txHash}`));
  }
  spentBy(ref: UtxoRef): Promise<TxPoint | null> {
    return Promise.resolve(this.spent.get(refKey(ref)) ?? null);
  }
  epochStakes(epochs: number): Promise<EpochStake[]> {
    return Promise.resolve(this.epochs.slice(-epochs));
  }
  accountRewards(stakeAddress: string): Promise<EpochReward[]> {
    return Promise.resolve(this.rewards.get(stakeAddress) ?? []);
  }
  submitTx(cborHex: string): Promise<string> {
    this.submitted.push(cborHex);
    return Promise.resolve(h("ee", 32));
  }
}

export const refKey = (ref: UtxoRef) => `${ref.txHash}#${String(ref.outputIndex)}`;
