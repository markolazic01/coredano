import { stakeAddress } from "../cardano/address.js";
import type { ChainReader } from "../chain/types.js";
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

export async function refreshStakingYield(chain: ChainReader, store: Store): Promise<void> {
  store.putEpochYields(await chain.epochStakes(KEPT_EPOCHS));
}

/** Pulls the rewards paid to every lender stake credential the indexer knows. */
export async function refreshLenderRewards(chain: ChainReader, store: Store): Promise<void> {
  for (const cred of store.lenderStakes()) {
    store.putRewards(cred.hash, await chain.accountRewards(stakeAddress(cred)));
  }
}
