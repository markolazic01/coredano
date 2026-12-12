import type { ChainReader } from "../chain/types.js";
import type { JobOutcome } from "../jobs.js";
import type { Store } from "../store.js";

/** Epochs per year on Cardano (365 days / 5-day epochs). */
export const EPOCHS_PER_YEAR = 73;
/** How many epochs the refresher keeps; the API serves any suffix of them. */
export const KEPT_EPOCHS = 30;

export interface YieldPoint {
  epoch: number;
  apyPct: number;
}

/** Network staking yield per epoch: total rewards / active stake × 73, in percent. */
export function stakingYieldPoints(store: Store, epochs: number): YieldPoint[] {
  return store
    .epochYields(epochs)
    .filter((e) => e.activeStake > 0n)
    .map((e) => ({
      epoch: e.epoch,
      apyPct:
        Math.round((Number(e.rewards) / Number(e.activeStake)) * EPOCHS_PER_YEAR * 100 * 100) / 100,
    }));
}

export function latestApyPct(store: Store): number | null {
  return stakingYieldPoints(store, 1).at(-1)?.apyPct ?? null;
}

/** "empty" while the chain has no pool history yet (a fresh devnet), so the job retries soon. */
export async function refreshStakingYield(chain: ChainReader, store: Store): Promise<JobOutcome> {
  const rows = await chain.epochStakes(KEPT_EPOCHS);
  store.putEpochYields(rows);
  return rows.some((r) => r.activeStake > 0n) ? "ok" : "empty";
}
