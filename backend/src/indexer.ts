import type { Block, ChainReader, ChainUtxo, TxPoint } from "./chain/types.js";
import type { Deployment } from "./deployment.js";
import type { IndexerStatus } from "./indexer-status.js";
import type { Logger } from "./logger.js";
import type { DecodePosition, Position } from "./sdk.js";
import { KEPT_BLOCKS, type ClosedAs, type PositionRow, type Store } from "./store.js";

export interface IndexerDeps {
  chain: ChainReader;
  store: Store;
  /** Re-read each sync, so a deploy or redeploy is picked up without a restart (IDX-7). */
  deployment: () => Deployment | null;
  decodePosition: DecodePosition;
  logger: Logger;
  status: IndexerStatus;
}

export interface SyncResult {
  /** False when the tip had not moved (or there is no deployment), so nothing was read. */
  scanned: boolean;
  rolledBack: boolean;
  /** UTxOs at the script that are not valid positions (QUALITY.md: skipped and counted). */
  skipped: number;
}

/** A tip that moves while the script is read is re-read this many times before giving up. */
const TIP_RETRIES = 3;
/** An offer is followed through at most accept, then repay or claim. */
const MAX_HOPS = 2;

const IDLE: SyncResult = { scanned: false, rolledBack: false, skipped: 0 };

/** What the indexer learned about a position that left the script's live set. */
type Gone =
  /** Spender not known yet (indexer lag): the row stays live and is retried next block. */
  | { kind: "pending" }
  | { kind: "closed"; closedAs: ClosedAs; at: TxPoint }
  /** Accepted between two scans; `then` is what happened to the loan afterwards. */
  | { kind: "accepted"; loan: Position; at: TxPoint; then: Gone }
  /** The spender moved the position NFT to an output that does not decode: keep the row. */
  | { kind: "undecodable" };

/**
 * Follows the YieldLoan script: one paged read of its UTxOs per new block, diffed against SQLite.
 * A rollback is detected from block hashes; the store is unwound to the fork point and rescanned.
 */
export class Indexer {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private lastSkipped = 0;

  constructor(private readonly deps: IndexerDeps) {}

  /** One sync, with its outcome recorded in the status (API-1). */
  async tick(): Promise<SyncResult> {
    const { status } = this.deps;
    try {
      const result = await this.syncOnce();
      if (status.current().kind !== "idle") status.markSynced();
      return result;
    } catch (err) {
      const error = (err as Error).message;
      status.apply({ type: "failed", error });
      this.deps.logger.error({ err: error }, "indexer sync failed");
      return IDLE;
    }
  }

  async syncOnce(): Promise<SyncResult> {
    const { chain, store, status } = this.deps;
    const deployment = this.deps.deployment();
    if (deployment === null) {
      status.apply({ type: "unavailable", reason: "not_deployed" });
      return IDLE;
    }
    status.apply({ type: "available" });
    if (store.bindDeployment(`${deployment.yieldloan.scriptHash}@${deployment.deployedAt}`)) {
      this.deps.logger.warn("a new deployment: the index starts over");
      status.apply({ type: "reset" });
    }

    let tip = await chain.tip();
    status.sawTip(tip);
    const last = store.tip();
    if (last?.hash === tip.hash) return IDLE;

    const rolledBack = last !== null && (await this.unwindIfForked(tip, last));
    const scriptHash = deployment.yieldloan.scriptHash;
    const { stakes, cursor } = await chain.scriptStakes(scriptHash, store.meta("stake_cursor"));

    // Read until the tip is the same before and after the read, so the stored tip describes
    // exactly the UTxO set that was reconciled (IDX-8).
    let utxos: ChainUtxo[] = [];
    for (let attempt = 0; ; attempt++) {
      utxos = await chain.scriptUtxos(scriptHash, [...store.lenderStakes(), ...stakes]);
      const after = await chain.tip();
      if (after.hash === tip.hash) break;
      if (attempt + 1 >= TIP_RETRIES) throw new Error("the chain tip kept moving during the scan");
      tip = after;
    }
    status.sawTip(tip);

    const { live, skipped, undecodable } = this.decodeAll(utxos, deployment);
    const changes = await this.reconcile(live, undecodable, deployment);
    store.transaction(() => {
      store.addLenderStakes(stakes);
      store.setMeta("stake_cursor", cursor);
      for (const apply of changes) apply();
      store.recordBlock(tip);
    });

    status.counts(skipped, undecodable.size);
    if (skipped !== this.lastSkipped) {
      // Logged when it changes, not on every poll (IDX-4).
      this.deps.logger.warn({ skipped }, "UTxOs at the script that are not valid positions");
      this.lastSkipped = skipped;
    }
    return { scanned: true, rolledBack, skipped };
  }

  start(intervalMs: number): void {
    const loop = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.tick();
      } finally {
        this.running = false;
        this.timer = setTimeout(() => void loop(), intervalMs);
      }
    };
    void loop();
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  /** Returns true when the stored chain is no longer the canonical one, after unwinding it. */
  private async unwindIfForked(tip: Block, last: Block): Promise<boolean> {
    if (tip.height > last.height && (await this.canonicalAt(last.height)).hash === last.hash) {
      return false;
    }
    let forkSlot: number | null = null;
    for (const block of this.deps.store.recentBlocks(KEPT_BLOCKS)) {
      if (block.height > tip.height) continue;
      const canonical = block.height === tip.height ? tip : await this.canonicalAt(block.height);
      if (canonical.hash === block.hash) {
        forkSlot = block.slot;
        break;
      }
    }
    if (forkSlot === null) {
      // No kept block is on this chain: a reset devnet, or a fork deeper than any we keep (IDX-5).
      this.deps.logger.error({ from: last.height, to: tip.height }, "chain reset: index cleared");
      this.deps.store.resetChainData();
      this.deps.status.apply({ type: "reset" });
      return true;
    }
    this.deps.logger.warn({ from: last.height, to: tip.height, forkSlot }, "rollback detected");
    this.deps.store.rollbackAfter(forkSlot);
    return true;
  }

  /** A missing block at or below the tip means the provider can't answer: an error, not a fork. */
  private async canonicalAt(height: number): Promise<Block> {
    const block = await this.deps.chain.blockAt(height);
    if (block === null) throw new Error(`block ${String(height)} is unknown to the chain provider`);
    return block;
  }

  private decodeAll(
    utxos: ChainUtxo[],
    deployment: Deployment,
  ): { live: Map<string, Position>; skipped: number; undecodable: Set<string> } {
    const live = new Map<string, Position>();
    const undecodable = new Set<string>();
    let skipped = 0;
    for (const utxo of utxos) {
      const position = this.decodeHeld(utxo, deployment);
      if (position !== null) {
        live.set(position.name, position);
        continue;
      }
      skipped++;
      for (const name of positionNftsIn(utxo, deployment)) undecodable.add(name);
    }
    for (const name of live.keys()) undecodable.delete(name);
    return { live, skipped, undecodable };
  }

  /** Never trust the datum alone: the UTxO must hold exactly one NFT named after the position. */
  private decodeHeld(utxo: ChainUtxo, deployment: Deployment): Position | null {
    let position: Position | null;
    try {
      position = this.deps.decodePosition(utxo, deployment);
    } catch {
      return null;
    }
    if (position === null) return null;
    const unit = deployment.yieldloan.scriptHash + position.name;
    return utxo.output.amount.some((a) => a.unit === unit && a.quantity === "1") ? position : null;
  }

  /** Reads what changed, and returns the writes, applied later in one transaction (IDX-8). */
  private async reconcile(
    live: Map<string, Position>,
    undecodable: Set<string>,
    deployment: Deployment,
  ): Promise<(() => void)[]> {
    const { chain, store } = this.deps;
    const stored = new Map(store.livePositions().map((row) => [row.name, row]));

    const changes: (() => void)[] = [];
    for (const position of live.values()) {
      const before = stored.get(position.name) ?? store.getPosition(position.name);
      const sameUtxo =
        before?.txHash === position.utxo.txHash && before.outputIndex === position.utxo.outputIndex;
      if (sameUtxo && before.closedAs === null) continue;
      const at = await chain.txPoint(position.utxo.txHash);
      changes.push(() => {
        this.recordLive(position, at);
      });
    }

    for (const row of stored.values()) {
      if (live.has(row.name)) continue;
      if (undecodable.has(row.name)) {
        // Still at the script, but no longer decodes (a datum or SDK mismatch): keep it (IDX-4).
        this.deps.logger.warn({ name: row.name }, "a known position no longer decodes");
        continue;
      }
      const gone = await this.follow(row, deployment, MAX_HOPS);
      changes.push(() => {
        this.recordGone(row.name, gone);
      });
    }
    return changes;
  }

  private recordLive(position: Position, at: TxPoint): void {
    const { store } = this.deps;
    store.upsertLive(position, position.kind === "active" ? at.time : null);
    store.addEvent(position.name, position.kind === "offer" ? "created" : "accepted", at);
  }

  private recordGone(name: string, gone: Gone): void {
    const { store } = this.deps;
    switch (gone.kind) {
      case "pending":
      case "undecodable":
        return;
      case "closed":
        store.closePosition(name, gone.closedAs, gone.at.time);
        store.addEvent(name, gone.closedAs, gone.at);
        return;
      case "accepted":
        this.recordLive(gone.loan, gone.at);
        this.recordGone(name, gone.then);
        return;
    }
  }

  /**
   * What happened to a position no longer at the script, read from the transaction that spent it
   * (LC-03, LC-05). Without a known spender nothing is guessed: the row waits for the next block.
   */
  private async follow(row: PositionRow, deployment: Deployment, hops: number): Promise<Gone> {
    const { chain } = this.deps;
    const scriptHash = deployment.yieldloan.scriptHash;
    const at = await chain.spentBy(
      { txHash: row.txHash, outputIndex: row.outputIndex },
      scriptHash,
    );
    if (at === null) {
      this.deps.logger.debug({ name: row.name }, "spender not found yet");
      return { kind: "pending" };
    }
    if (row.kind === "active") return { kind: "closed", closedAs: closingKind(row, at.time), at };

    const outputs = await chain.txOutputs(at.txHash);
    const moved = outputs.find((u) => positionNftsIn(u, deployment).includes(row.name));
    // spec/yieldloan.md, Cancel: the NFT is burned. Accept moves it to the loan output.
    if (moved === undefined) return { kind: "closed", closedAs: "cancelled", at };
    const loan = this.decodeHeld(moved, deployment);
    if (loan?.kind !== "active" || hops <= 1) return { kind: "undecodable" };
    const loanRow: PositionRow = {
      ...row,
      kind: "active",
      txHash: loan.utxo.txHash,
      outputIndex: loan.utxo.outputIndex,
      repayFrom: loan.repayFrom,
      defaultFrom: loan.defaultFrom,
    };
    return { kind: "accepted", loan, at, then: await this.follow(loanRow, deployment, hops - 1) };
  }
}

/** Names of the position NFTs a UTxO holds (unit = script hash + 32-byte name). */
function positionNftsIn(utxo: ChainUtxo, deployment: Deployment): string[] {
  const policy = deployment.yieldloan.scriptHash;
  return utxo.output.amount
    .filter((a) => a.unit.startsWith(policy) && a.unit.length === policy.length + 64)
    .map((a) => a.unit.slice(policy.length));
}

/**
 * spec/yieldloan.md, Repay and Claim default: a repay must end before `default_from` and a claim
 * must start at or after it, so the spending block's time tells them apart.
 */
export function closingKind(row: PositionRow, spentAt: number): ClosedAs {
  if (row.kind === "offer") return "cancelled";
  return row.defaultFrom !== null && spentAt >= row.defaultFrom ? "claimed" : "repaid";
}
