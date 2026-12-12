// The protocol values per network (INTERFACES.md section 6): what deploy
// writes into Settings and `deployments/<network>.json`.
import type { AssetId, DeploymentParams, Network, ProtocolSettings } from "./types.js";

const DAY = 86_400_000;

const SHARED = {
  minPrincipal: "1000000",
  feeFixedPpm: 0,
  feePerYearPpm: 0,
  minRatioBps: 25_000,
  maxRatioBps: 50_000,
  minPrice: { num: "10000", den: "1" },
  maxPrice: { num: "100000000", den: "1" },
  treasuryShareBps: 1000,
};

const PUBLIC: DeploymentParams = {
  ...SHARED,
  minDurationMs: 14 * DAY,
  maxDurationMs: 365 * DAY,
  repayWindowMs: 7 * DAY,
  graceMs: 3 * DAY,
  maxValidityMs: 3_600_000,
  maxPriceAgeMs: 3_600_000,
  noticeMs: 14 * DAY,
};

export const NETWORK_PARAMS: Record<Network, DeploymentParams> = {
  devnet: {
    ...SHARED,
    minDurationMs: 120_000,
    maxDurationMs: 21_900_000,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    maxValidityMs: 600_000,
    maxPriceAgeMs: 900_000,
    noticeMs: 120_000,
  },
  preview: PUBLIC,
  preprod: PUBLIC,
};

/** The price updater's cadence (INTERFACES.md section 6): refresh every 5 min, or on a 0.5% move. */
export const PRICE_REFRESH_MS = 300_000;
export const PRICE_MOVE_BPS = 50;

/** The Settings value for deployment parameters. */
export function settingsFromParams(
  params: DeploymentParams,
  ids: { principal: AssetId; priceNft: AssetId; treasuryAddress: string },
): ProtocolSettings {
  return {
    version: 1,
    principal: ids.principal,
    minPrincipal: BigInt(params.minPrincipal),
    minDurationMs: params.minDurationMs,
    maxDurationMs: params.maxDurationMs,
    feeFixedPpm: params.feeFixedPpm,
    feePerYearPpm: params.feePerYearPpm,
    repayWindowMs: params.repayWindowMs,
    graceMs: params.graceMs,
    maxValidityMs: params.maxValidityMs,
    treasuryAddress: ids.treasuryAddress,
    paused: false,
    minRatioBps: params.minRatioBps,
    maxRatioBps: params.maxRatioBps,
    priceNft: ids.priceNft,
    maxPriceAgeMs: params.maxPriceAgeMs,
    minPrice: { num: BigInt(params.minPrice.num), den: BigInt(params.minPrice.den) },
    maxPrice: { num: BigInt(params.maxPrice.num), den: BigInt(params.maxPrice.den) },
    noticeMs: params.noticeMs,
    treasuryShareBps: params.treasuryShareBps,
  };
}
