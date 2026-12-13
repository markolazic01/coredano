import type { AppConfig, Pool, PriceView } from "../lib/api/schemas";
import { useApi, type Loadable } from "./useApi";

/** Re-read every 30 s, so a pause or a new Settings value shows up without a reload (DATA-1). */
export const useConfig = (): Loadable<AppConfig> =>
  useApi((a) => a.config(), "config", { pollMs: 30_000 });

/** The protocol's published price (spec 4.3); re-read every 30 s so staleness shows. */
export const usePrice = (): Loadable<PriceView | null> =>
  useApi((a) => a.price(), "price", { pollMs: 30_000, keepStale: false });

/** Stake pools for the Lend form's Advanced section and "Change pool". */
export const usePools = (): Loadable<{ pools: Pool[] }> =>
  useApi((a) => a.pools(), "pools");

/** The principal token's Mesh unit: policy id + asset name. */
export const principalUnit = (c: AppConfig): string =>
  `${c.principal.policyId}${c.principal.assetName}`;
