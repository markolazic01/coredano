// The optional reward keeper (INTERFACES.md 4.2, spec 8): for each open position whose rewards
// anyone may withdraw (`rewards_to = Some(a)`, SM-S07) and whose balance is at least
// KEEPER_MIN_LOVELACE, build and submit the withdrawal from the keeper wallet.
import type { JobOutcome } from "./jobs.js";
import type { Logger } from "./logger.js";
import type { Store } from "./store.js";

export interface KeeperDeps {
  store: Store;
  minLovelace: bigint;
  withdraw: (positionId: string) => Promise<string>;
  now: () => number;
  /** After a submit, the position is skipped this long, while the stake account catches up. */
  cooldownMs: number;
  logger: Logger;
}

export class Keeper {
  private readonly submitted = new Map<string, number>();

  constructor(private readonly deps: KeeperDeps) {}

  /** The positions due a withdrawal now. */
  due(): string[] {
    const { store, minLovelace, now, cooldownMs } = this.deps;
    const t = now();
    return store.keeperPositions().flatMap((row) => {
      if (row.position.datum.terms.rewardsTo === null) return [];
      const account = store.stakeAccount(row.id);
      if (account === null || account.withdrawable < minLovelace || account.withdrawable === 0n) {
        return [];
      }
      const last = this.submitted.get(row.id);
      if (last !== undefined && t - last < cooldownMs) return [];
      return [row.id];
    });
  }

  async runOnce(): Promise<{ submitted: string[]; failed: string[] }> {
    const submitted: string[] = [];
    const failed: string[] = [];
    for (const id of this.due()) {
      try {
        const txHash = await this.deps.withdraw(id);
        this.submitted.set(id, this.deps.now());
        submitted.push(txHash);
        this.deps.logger.info({ id, txHash }, "keeper withdrew rewards");
      } catch (err) {
        failed.push(id);
        this.deps.logger.warn({ id, err: (err as Error).message }, "keeper withdrawal failed");
      }
    }
    return { submitted, failed };
  }

  async job(): Promise<JobOutcome> {
    const { failed } = await this.runOnce();
    return failed.length === 0 ? "ok" : "empty";
  }
}
