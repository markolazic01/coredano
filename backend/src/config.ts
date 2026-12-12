import { z } from "zod";

const blankToUndefined = (value: unknown) => (value === "" ? undefined : value);

const envSchema = z.object({
  CARDANO_NETWORK: z.preprocess(blankToUndefined, z.enum(["devnet", "preprod"]).default("devnet")),
  INDEXER_URL: z.preprocess(blankToUndefined, z.url().optional()),
  BLOCKFROST_PROJECT_ID: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  BACKEND_PORT: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(65535).default(8787),
  ),
  FRONTEND_ORIGIN: z.preprocess(blankToUndefined, z.url().default("http://localhost:5173")),
  BACKEND_DATA_DIR: z.preprocess(blankToUndefined, z.string().default(".cache")),
  POLL_INTERVAL_MS: z.preprocess(blankToUndefined, z.coerce.number().int().min(200).default(1000)),
  REWARDS_REFRESH_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1000).default(300_000),
  ),
  STAKING_REFRESH_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1000).default(3_600_000),
  ),
  LOG_LEVEL: z.preprocess(
    blankToUndefined,
    z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ),
});

export type Network = "devnet" | "preprod";

/** Where a preprod project id points when INDEXER_URL is blank; the off-chain deploy applies the same rule. */
export const BLOCKFROST_PREPROD_URL = "https://cardano-preprod.blockfrost.io/api/v0";

export interface Config {
  network: Network;
  indexerUrl: string | undefined;
  blockfrostProjectId: string | undefined;
  port: number;
  frontendOrigin: string;
  dataDir: string;
  pollIntervalMs: number;
  /** How often lender rewards are re-read; the demo's short epochs want it faster. */
  rewardsRefreshMs: number;
  /** How often the network staking yield is re-read (JOB-1); a short devnet epoch wants it faster. */
  stakingRefreshMs: number;
  logLevel: z.infer<typeof envSchema>["LOG_LEVEL"];
}

/** Parses the environment. Throws with the offending keys, never their values. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`invalid environment: ${keys}`);
  }
  const e = parsed.data;
  return {
    network: e.CARDANO_NETWORK,
    indexerUrl:
      e.INDEXER_URL ??
      (e.CARDANO_NETWORK === "preprod" && e.BLOCKFROST_PROJECT_ID !== undefined
        ? BLOCKFROST_PREPROD_URL
        : undefined),
    blockfrostProjectId: e.BLOCKFROST_PROJECT_ID,
    port: e.BACKEND_PORT,
    frontendOrigin: e.FRONTEND_ORIGIN,
    dataDir: e.BACKEND_DATA_DIR,
    pollIntervalMs: e.POLL_INTERVAL_MS,
    rewardsRefreshMs: e.REWARDS_REFRESH_MS,
    stakingRefreshMs: e.STAKING_REFRESH_MS,
    logLevel: e.LOG_LEVEL,
  };
}
