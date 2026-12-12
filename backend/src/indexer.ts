import type { Credential } from "./cardano/address.js";
import type { Block, ChainReader, ChainUtxo, TxPoint, TxUtxos, UtxoRef } from "./chain/types.js";
import {
  deploymentIdentity,
  priceUnit,
  settingsUnit,
  stateUnit,
  type Deployment,
} from "./deployment.js";
import type { Position, ProtocolSettings } from "./domain.js";
import type { IndexerStatus } from "./indexer-status.js";
import type { Logger } from "./logger.js";
import { findPrice, type PriceState } from "./price/record.js";
import type { DecodePosition, DecodeSettings } from "./sdk.js";
import { KEPT_BLOCKS, type PositionRow, type Store } from "./store.js";
import { classify } from "./transitions.js";

export interface IndexerDeps {
  chain: ChainReader;
  store: Store;
  /** Re-read each sync, so a deploy or redeploy is picked up without a restart (IDX-7). */
  deployment: () => Deployment | null;
  decodePosition: DecodePosition;
  /** Null without the SDK: Settings are then unknown (`paused` null), the rest still works. */
  decodeSettings: DecodeSettings | null;
  logger: Logger;
  status: IndexerStatus;
  /** Called after a sync that changed positions, with their ids (holders, stake refresh). */
  afterSync?: (changed: string[]) => Promise<void>;
}

export interface SyncResult {
  /** False when the tip had not moved (or there is no deployment), so nothing was read. */
  scanned: boolean;
  rolledBack: boolean;
  /** UTxOs at the script that are not valid positions (QUALITY.md: skipped and counted). */
  skipped: number;
  /** Positions whose state changed in this sync. */
  changed: string[];
}

/** A tip that moves while the script is read is re-read this many times before giving up. */
const TIP_RETRIES = 3;
/** The longest history walked for one position in one sync (offer, take, repost, ... ). */
export const MAX_HOPS = 30;

const IDLE: SyncResult = { scanned: false, rolledBack: false, skipped: 0, changed: [] };

/** One transaction in a position's life: the datum it spent (null: Create) and produced (null: Close). */
export interface Hop {
  prev: Position | null;
  next: Position | null;
  at: TxPoint;
  tx: TxUtxos;
}

const sameRef = (a: UtxoRef, b: UtxoRef) =>
  a.txHash === b.txHash && a.outputIndex === b.outputIndex;
const holds = (utxo: ChainUtxo, unit: string) =>
  utxo.output.amount.some((a) => a.unit === unit && a.quantity === "1");

/**
 * Follows the YieldLoan positions: one read of the loan script's UTxOs per new block, diffed
 * against SQLite by state token. A changed position's history is walked transaction by
 * transaction (each one is an event); a rollback is detected from block hashes and unwound.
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
      if (result.changed.length > 0 && this.deps.afterSync) {
        await this.deps.afterSync(result.changed).catch((err: unknown) => {
          this.deps.logger.warn({ err: (err as Error).message }, "after-sync refresh failed");
        });
      }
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
    if (store.bindDeployment(deploymentIdentity(deployment))) {
      this.deps.logger.warn("a new deployment: the index starts over");
      status.apply({ type: "reset" });
    }

    let tip = await chain.tip();
    status.sawTip(tip);
    const last = store.tip();
    if (last?.hash === tip.hash) return IDLE;

    const rolledBack = last !== null && (await this.unwindIfForked(tip, last));
    const scriptHash = deployment.loan.scriptHash;
    const { stakes, cursor } = await chain.scriptStakes(scriptHash, store.meta("stake_cursor"));

    // Read until the tip is the same before and after the read, so the stored tip describes
    // exactly the UTxO set that was reconciled (IDX-8).
    let read: { utxos: ChainUtxo[]; settings: ChainUtxo[]; price: ChainUtxo[] };
    for (let attempt = 0; ; attempt++) {
      read = {
        utxos: await chain.scriptUtxos(scriptHash, [...store.loanStakes(), ...stakes]),
        settings: await chain.utxosWith(deployment.settings.address, settingsUnit(deployment)),
        price: await chain.utxosWith(deployment.price.address, priceUnit(deployment)),
      };
      const after = await chain.tip();
      if (after.hash === tip.hash) break;
      if (attempt + 1 >= TIP_RETRIES) throw new Error("the chain tip kept moving during the scan");
      tip = after;
    }
    status.sawTip(tip);

    const { live, skipped, undecodable } = this.decodeAll(read.utxos, deployment);
    const { writes, changed, found } = await this.reconcile(live, undecodable, deployment);
    const settings = this.settingsFrom(read.settings, deployment);
    const price = findPrice(read.price, priceUnit(deployment));
    store.transaction(() => {
      store.addLoanStakes([...stakes, ...found]);
      store.setMeta("stake_cursor", cursor);
      for (const apply of writes) apply();
      if (settings === null) store.clearSnapshot("settings");
      else store.setSnapshot("settings", settings, tip.time);
      if (price === null) store.clearSnapshot("price");
      else store.setSnapshot("price", price.state satisfies PriceState, tip.time);
      store.recordBlock(tip);
    });

    status.counts(skipped, undecodable.size);
    if (skipped !== this.lastSkipped) {
      // Logged when it changes, not on every poll (IDX-4).
      this.deps.logger.warn({ skipped }, "UTxOs at the script that are not valid positions");
      this.lastSkipped = skipped;
    }
    return { scanned: true, rolledBack, skipped, changed };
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

  private settingsFrom(utxos: ChainUtxo[], deployment: Deployment): ProtocolSettings | null {
    const decode = this.deps.decodeSettings;
    if (decode === null) return null;
    const unit = settingsUnit(deployment);
    const found = utxos.flatMap((u) => {
      if (!holds(u, unit)) return [];
      try {
        const s = decode(u, deployment);
        return s === null ? [] : [s];
      } catch {
        return [];
      }
    });
    return found.length === 1 ? (found[0] ?? null) : null;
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
        live.set(position.id, position);
        continue;
      }
      skipped++;
      for (const id of stateTokensIn(utxo, deployment)) undecodable.add(id);
    }
    for (const id of live.keys()) undecodable.delete(id);
    return { live, skipped, undecodable };
  }

  /**
   * Never trust the datum alone (SM-G02): the UTxO must hold exactly one state token, the one
   * named after the position the SDK decoded.
   */
  decodeHeld(utxo: ChainUtxo, deployment: Deployment): Position | null {
    let position: Position | null;
    try {
      position = this.deps.decodePosition(utxo, deployment);
    } catch {
      return null;
    }
    if (position === null) return null;
    const unit = stateUnit(deployment, position.id);
    if (position.units.state !== unit) return null;
    const stateTokens = utxo.output.amount.filter((a) =>
      a.unit.startsWith(`${deployment.loan.policyId}00`),
    );
    if (stateTokens.length !== 1 || !holds(utxo, unit)) return null;
    return position;
  }

  /** Reads what changed, and returns the writes, applied later in one transaction (IDX-8). */
  private async reconcile(
    live: Map<string, Position>,
    undecodable: Set<string>,
    deployment: Deployment,
  ): Promise<{ writes: (() => void)[]; changed: string[]; found: Credential[] }> {
    const { store } = this.deps;
    const writes: (() => void)[] = [];
    const changed: string[] = [];
    const found: Credential[] = [];

    for (const position of live.values()) {
      const before = store.getPosition(position.id);
      if (
        before !== null &&
        before.state !== "closed" &&
        sameRef(before.position.utxo, position.utxo)
      ) {
        continue;
      }
      const stopAt = before === null ? null : before.position.utxo;
      const hops = await this.walkBack(position, stopAt, deployment);
      changed.push(position.id);
      writes.push(() => {
        this.applyHops(position.id, hops);
        this.upsert(position, hops);
      });
    }

    for (const row of store.openPositions()) {
      if (live.has(row.id)) continue;
      if (undecodable.has(row.id)) {
        // Still at the script, but no longer decodes (a datum or SDK mismatch): keep it (IDX-4).
        this.deps.logger.warn({ id: row.id }, "a known position no longer decodes");
        continue;
      }
      const walk = await this.walkForward(row, deployment);
      if (walk.hops.length === 0) continue;
      changed.push(row.id);
      const lastNext = walk.hops.at(-1)?.next ?? null;
      // A position that moved to an address the scan did not ask for (byAddress): ask next time.
      if (lastNext !== null) found.push({ type: "script", hash: lastNext.stake.scriptHash });
      writes.push(() => {
        this.applyHops(row.id, walk.hops);
        const end = walk.hops.at(-1);
        if (end === undefined) return;
        // A closed row keeps its last live state: the one before the Close, if seen on the way.
        const lastLive = walk.hops.findLast((hop) => hop.next !== null)?.next ?? null;
        if (lastLive !== null) this.upsert(lastLive, walk.hops);
        if (end.next === null) store.closePosition(row.id, end.at);
      });
    }
    return { writes, changed, found };
  }

  private upsert(position: Position, hops: Hop[]): void {
    const last = hops.at(-1)?.at ?? { txHash: position.utxo.txHash, slot: 0, time: 0 };
    // first_slot / created_at keep the earliest point the walk reached.
    this.deps.store.upsertLive(position, last, hops[0]?.at ?? last);
  }

  /**
   * Walks back from the live UTxO, transaction by transaction, through the input that held the
   * state token, until the stored UTxO (`stopAt`), the Create (no input holds it), or MAX_HOPS.
   * Oldest hop first.
   */
  async walkBack(live: Position, stopAt: UtxoRef | null, deployment: Deployment): Promise<Hop[]> {
    const { chain } = this.deps;
    const unit = stateUnit(deployment, live.id);
    const hops: Hop[] = [];
    let current = live;
    for (let i = 0; i < MAX_HOPS; i++) {
      const tx = await chain.txUtxos(current.utxo.txHash);
      const at = await chain.txPoint(current.utxo.txHash);
      const input = tx.inputs.find((u) => holds(u, unit));
      if (input === undefined) {
        hops.unshift({ prev: null, next: current, at, tx });
        return hops;
      }
      const prev = this.decodeHeld(input, deployment);
      if (prev === null) {
        // The spent input held the state token but does not decode: what this transaction did
        // is unknown, so no event is guessed for it (IDX-3).
        this.deps.logger.warn(
          { id: live.id, txHash: at.txHash },
          "an earlier state does not decode",
        );
        return hops;
      }
      hops.unshift({ prev, next: current, at, tx });
      if (stopAt !== null && sameRef(input.input, stopAt)) return hops;
      current = prev;
    }
    this.deps.logger.warn({ id: live.id }, "history longer than MAX_HOPS: older events skipped");
    return hops;
  }

  /**
   * Walks forward from a stored position no longer in the live set: the transaction that spent
   * it, the output that holds the state token (none: Close burned it), and on. Without a known
   * spender nothing is guessed: the row waits for the next block (indexer lag).
   */
  async walkForward(row: PositionRow, deployment: Deployment): Promise<{ hops: Hop[] }> {
    const { chain } = this.deps;
    const unit = stateUnit(deployment, row.id);
    const hops: Hop[] = [];
    let prev: Position = row.position;
    for (let i = 0; i < MAX_HOPS; i++) {
      const at = await chain.spentBy(prev.utxo, deployment.loan.scriptHash);
      if (at === null) return { hops };
      const tx = await chain.txUtxos(at.txHash);
      const out = tx.outputs.find((u) => holds(u, unit));
      if (out === undefined) {
        hops.push({ prev, next: null, at, tx });
        return { hops };
      }
      const next = this.decodeHeld(out, deployment);
      if (next === null) {
        this.deps.logger.warn(
          { id: row.id },
          "the state token moved to an output that does not decode",
        );
        return { hops };
      }
      hops.push({ prev, next, at, tx });
      prev = next;
    }
    return { hops };
  }

  /** Records each hop as an event, the borrower tokens minted, and who received the tokens. */
  private applyHops(id: string, hops: Hop[]): void {
    const { store, logger } = this.deps;
    for (const hop of hops) {
      const t = classify(hop.prev?.datum ?? null, hop.next?.datum ?? null, hop.at.time);
      if (t === null) {
        logger.warn(
          { id, txHash: hop.at.txHash, from: hop.prev?.datum.state, to: hop.next?.datum.state },
          "a position transition no valid transaction makes",
        );
      } else {
        store.addEvent(id, t.type, hop.at, t.cycle, t.detail);
      }
      const next = hop.next;
      if (next?.datum.state === "active" && next.units.borrower !== null) {
        store.addBorrowerToken(next.units.borrower, id, next.datum.cycle, hop.at.slot);
      }
      // Where the transaction left the side tokens (minted to, returned to, or burned).
      const units = new Map<string, "lender" | "borrower">();
      for (const p of [hop.prev, hop.next]) {
        if (p === null) continue;
        units.set(p.units.lender, "lender");
        if (p.units.borrower !== null) units.set(p.units.borrower, "borrower");
      }
      for (const [unit, side] of units) {
        const out = hop.tx.outputs.find((u) => holds(u, unit));
        const spent = hop.tx.inputs.some((u) => holds(u, unit));
        if (out !== undefined) store.setHolder(unit, id, side, out.output.address, hop.at.txHash);
        else if (spent) store.setHolder(unit, id, side, null, hop.at.txHash);
      }
    }
  }
}

/** Ids of the positions whose state token a UTxO holds (unit = policy + `00` + 28-byte id). */
function stateTokensIn(utxo: ChainUtxo, deployment: Deployment): string[] {
  const prefix = `${deployment.loan.policyId}00`;
  return utxo.output.amount
    .filter((a) => a.unit.startsWith(prefix) && a.unit.length === prefix.length + 56)
    .map((a) => a.unit.slice(prefix.length));
}
