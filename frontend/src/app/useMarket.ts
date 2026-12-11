import type { AppConfig } from "../lib/api/schemas";
import { averageApy, type StakingApy } from "../lib/loan";
import { useApi, type Loadable } from "./useApi";

/** Re-read every 30 s, so a missing price or a pause shows up without a reload (DATA-1). */
export const useConfig = (): Loadable<AppConfig> =>
  useApi((a) => a.config(), "config", { pollMs: 30_000 });

/** The average staking yield of the last 10 epochs; `estimate` while on the fallback (DATA-3). */
export function useStakingApy(): StakingApy {
  const y = useApi((a) => a.stakingYield(10), "staking-yield");
  return averageApy(y.state === "ready" ? y.data.points : []);
}

/** The principal token's Mesh unit: policy id + asset name. */
export const principalUnit = (c: AppConfig): string =>
  `${c.principal.policyId}${c.principal.assetName}`;
