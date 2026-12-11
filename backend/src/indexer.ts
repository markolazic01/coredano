import type { Block, ChainReader, ChainUtxo } from "./chain/types.js";
import type { Deployment } from "./deployment.js";
import type { Logger } from "./logger.js";
import type { DecodePosition, Position } from "./sdk.js";
import type { ClosedAs, PositionRow, Store } from "./store.js";

export interface IndexerDeps {
  chain: ChainReader;
  store: Store;
  deployment: Deployment;
  decodePosition: DecodePosition;
  logger: Logger;
}

export interface SyncResult {
  /** False when the tip had not moved, so nothing was read. */
  scanned: boolean;
  rolledBack: boolean;
  /** UTxOs at the script that are not valid positions (QUALITY.md: skipped and counted). */
  skipped: number;
}

const FORK_SEARCH_DEPTH = 50;

/**
 * Follows the YieldLoan script: one paged read of its UTxOs per new block, diffed against SQLite.
 * A rollback is detected from block hashes; the store is unwound to the fork point and rescanned.
 */
export class Indexer {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(private readonly deps: IndexerDeps) {}

  async syncOnce(): Promise<SyncResult> {
    const { chain, store } = this.deps;
    const tip = await chain.tip();
    const last = store.tip();
    if (last?.hash === tip.hash) return { scanned: false, rolledBack: false, skipped: 0 };

    const rolledBack = last !== null && (await this.unwindIfForked(tip, last));
    const utxos = await chain.scriptUtxos(
      this.deps.deployment.yieldloan.scriptHash,
      store.lenderStakes(),
    );
    const { live, skipped } = this.decodeAll(utxos);
    await this.reconcile(live, tip);
    store.recordBlock(tip);
    if (skipped > 0)
      this.deps.logger.warn({ skipped }, "skipped UTxOs that are not valid positions");
    return { scanned: true, rolledBack, skipped };
  }

  start(intervalMs: number): void {
    const loop = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.syncOnce();
      } catch (err) {
        this.deps.logger.error({ err: (err as Error).message }, "indexer sync failed");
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
    if (
      tip.height > last.height &&
      (await this.deps.chain.blockAt(last.height))?.hash === last.hash
    ) {
      return false;
    }
    let forkSlot = -1;
    for (const block of this.deps.store.recentBlocks(FORK_SEARCH_DEPTH)) {
      if (block.height > tip.height) continue;
      const canonical =
        block.height === tip.height ? tip : await this.deps.chain.blockAt(block.height);
      if (canonical?.hash === block.hash) {
        forkSlot = block.slot;
        break;
      }
    }
    this.deps.logger.warn({ from: last.height, to: tip.height, forkSlot }, "rollback detected");
    this.deps.store.rollbackAfter(forkSlot);
    return true;
  }

  private decodeAll(utxos: ChainUtxo[]): { live: Map<string, Position>; skipped: number } {
    const live = new Map<string, Position>();
    let skipped = 0;
    for (const utxo of utxos) {
      const position = this.safeDecode(utxo);
      if (position === null || !this.holdsPositionNft(utxo, position.name)) skipped++;
      else live.set(position.name, position);
    }
    return { live, skipped };
  }

  private safeDecode(utxo: ChainUtxo): Position | null {
    try {
      return this.deps.decodePosition(utxo, this.deps.deployment);
    } catch {
      return null;
    }
  }

  /** Never trust the datum alone: the UTxO must hold exactly one NFT named after the position. */
  private holdsPositionNft(utxo: ChainUtxo, name: string): boolean {
    const unit = this.deps.deployment.yieldloan.scriptHash + name;
    return utxo.output.amount.some((a) => a.unit === unit && a.quantity === "1");
  }

  private async reconcile(live: Map<string, Position>, tip: Block): Promise<void> {
    const { chain, store } = this.deps;
    const stored = new Map(store.livePositions().map((row) => [row.name, row]));

    const changes: (() => void)[] = [];
    for (const position of live.values()) {
      const before = stored.get(position.name) ?? store.getPosition(position.name);
      const sameUtxo =
        before?.txHash === position.utxo.txHash && before.outputIndex === position.utxo.outputIndex;
      if (sameUtxo && before.closedAs === null) continue;
      const at = await chain.txPoint(position.utxo.txHash);
      const event = position.kind === "offer" ? "created" : "accepted";
      changes.push(() => {
        store.upsertLive(position);
        store.addEvent(position.name, event, at);
      });
    }

    for (const row of stored.values()) {
      if (live.has(row.name)) continue;
      const spent = await chain.spentBy(
        { txHash: row.txHash, outputIndex: row.outputIndex },
        this.deps.deployment.yieldloan.scriptHash,
      );
      if (spent === null && ambiguousWithoutSpender(row, tip.time)) {
        // Repaid or claimed is decided by the spender's time; retry on a later sync.
        this.deps.logger.debug({ name: row.name }, "spender not found yet");
        continue;
      }
      const at = spent ?? { txHash: "", slot: tip.slot, time: tip.time };
      const closedAs = closingKind(row, at.time);
      changes.push(() => {
        store.closePosition(row.name, closedAs, at.time);
        store.addEvent(row.name, closedAs, at);
      });
    }

    store.transaction(() => {
      for (const apply of changes) apply();
    });
  }
}

/**
 * spec/yieldloan.md, Repay and Claim default: a repay must end before `default_from` and a claim
 * must start at or after it, so the spending block's time tells them apart.
 */
/** Before default_from only a repay can spend a loan, so the tip's time is enough. */
function ambiguousWithoutSpender(row: PositionRow, tipTime: number): boolean {
  return row.kind === "active" && row.defaultFrom !== null && tipTime >= row.defaultFrom;
}

export function closingKind(row: PositionRow, spentAt: number): ClosedAs {
  if (row.kind === "offer") return "cancelled";
  return row.defaultFrom !== null && spentAt >= row.defaultFrom ? "claimed" : "repaid";
}
