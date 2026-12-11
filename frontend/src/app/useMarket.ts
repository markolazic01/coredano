import type { AppConfig } from "../lib/api/schemas";
import { averageApy } from "../lib/loan";
import { useApi, type Loadable } from "./useApi";

export const useConfig = (): Loadable<AppConfig> =>
  useApi((a) => a.config(), "config");

/** The average staking yield of the last 10 epochs, with a fallback until it loads. */
export function useStakingApy(): {
  apy: number;
  points: { epoch: number; apyPct: number }[];
} {
  const y = useApi((a) => a.stakingYield(10), "staking-yield");
  const points = y.state === "ready" ? y.data.points : [];
  return { apy: averageApy(points), points };
}
