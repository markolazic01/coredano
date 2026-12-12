// Who holds each side's token (spec 1, "Each side of a loan is a token"). The indexer records
// where a position transaction left the tokens; this job follows plain transfers between
// position transactions (UC9) and records each one as a `transferred` event.
import type { ChainReader } from "./chain/types.js";
import type { JobOutcome } from "./jobs.js";
import type { Side, Store } from "./store.js";

export interface HolderSyncDeps {
  chain: ChainReader;
  store: Store;
}

export class HolderSync {
  constructor(private readonly deps: HolderSyncDeps) {}

  /** Re-reads the holder of every tracked token, or only those of `positionIds`. */
  async refresh(positionIds?: string[]): Promise<JobOutcome> {
    const { store } = this.deps;
    const only = positionIds === undefined ? null : new Set(positionIds);
    const units = store.trackedUnits().filter((u) => only === null || only.has(u.positionId));
    const failed: string[] = [];
    for (const u of units) {
      try {
        await this.refreshUnit(u.unit, u.positionId, u.side);
      } catch (err) {
        failed.push(`${u.unit}: ${(err as Error).message}`);
      }
    }
    if (failed.length > 0) throw new Error(`holder refresh failed for ${failed.join("; ")}`);
    return "ok";
  }

  private async refreshUnit(unit: string, positionId: string, side: Side): Promise<void> {
    const { chain, store } = this.deps;
    const holders = (await chain.holdersOf(unit)).filter((h) => h.quantity > 0n);
    const holder = holders.length === 1 ? (holders[0]?.address ?? null) : null;
    const before = store.holder(unit);
    if (holder === before?.address) return;
    if (holder === null) {
      store.setHolder(unit, positionId, side, null, null);
      return;
    }
    // The transaction that put the token where it is now: the holder's UTxO carrying it.
    const [utxo] = await chain.utxosWith(holder, unit);
    const txHash = utxo?.input.txHash ?? null;
    const at = txHash === null ? null : await chain.txPoint(txHash);
    store.transaction(() => {
      store.setHolder(unit, positionId, side, holder, txHash);
      // A move by a position transaction is already that transaction's event; only a plain
      // payment of the token is a transfer.
      if (before !== null && at !== null && !store.hasEventTx(positionId, at.txHash)) {
        const cycle =
          side === "borrower"
            ? (store.borrowerToken(unit)?.cycle ?? 0)
            : (store.getPosition(positionId)?.position.datum.cycle ?? 0);
        store.addEvent(positionId, "transferred", at, cycle, {
          side,
          unit,
          from: before.address,
          to: holder,
        });
      }
    });
  }
}
