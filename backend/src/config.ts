import { z } from "zod";
import type { Network } from "./domain.js";

export type { Network };

const blankToUndefined = (value: unknown) => (value === "" ? undefined : value);
const onOff = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
  z
    .enum(["on", "off", "true", "false", "1", "0"])
    .transform((v) => ["on", "true", "1"].includes(v)),
);

const envSchema = z.object({
  CARDANO_NETWORK: z.preprocess(
    blankToUndefined,
    z.enum(["devnet", "preview", "preprod"]).default("devnet"),
  ),
  INDEXER_URL: z.preprocess(blankToUndefined, z.url().optional()),
  BLOCKFROST_PROJECT_ID: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  BACKEND_PORT: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(65535).default(8787),
  ),
  FRONTEND_ORIGIN: z.preprocess(blankToUndefined, z.url().default("http://localhost:5173")),
  BACKEND_DATA_DIR: z.preprocess(blankToUndefined, z.string().default(".cache")),
  // demo IR-1: another deployment file than deployments/<network>.json (a side deployment).
  DEPLOYMENT_FILE: z.preprocess(blankToUndefined, z.string().endsWith(".json").optional()),
  POLL_INTERVAL_MS: z.preprocess(blankToUndefined, z.coerce.number().int().min(200).default(1000)),
  REWARDS_REFRESH_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1000).default(300_000),
  ),
  STAKING_REFRESH_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1000).default(3_600_000),
  ),
  /** The protocol's default stake pool for new offers (bech32 `pool1...` or hex); the app has no picker. */
  DEFAULT_POOL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  LOG_LEVEL: z.preprocess(
    blankToUndefined,
    z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ),
  PRICE_UPDATER: z.preprocess(blankToUndefined, onOff.optional()),
  PRICE_SOURCES: z.preprocess(
    blankToUndefined,
    z
      .string()
      .default("coingecko,binance,kraken")
      .transform((s) =>
        s
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter((x) => x !== ""),
      )
      .pipe(z.array(z.enum(["coingecko", "binance", "kraken"])).min(1)),
  ),
  PRICE_REFRESH_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(10_000).default(300_000),
  ),
  PRICE_MOVE_BPS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(10_000).default(50),
  ),
  PRICE_SIGNER_MNEMONIC: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  DEPLOYER_MNEMONIC: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  PRICE_FIXED_USD: z.preprocess(blankToUndefined, z.coerce.number().positive().optional()),
  KEEPER_ENABLED: z.preprocess(blankToUndefined, onOff.default(false)),
  KEEPER_INTERVAL_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1000).default(60_000),
  ),
  KEEPER_MIN_LOVELACE: z.preprocess(
    blankToUndefined,
    z.coerce.bigint().nonnegative().default(2_000_000n),
  ),
  KEEPER_MNEMONIC: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  // Test funds (README, Test funds). The faucet key only sends; never the deployer's.
  FAUCET_MNEMONIC: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  FAUCET_USDC_AMOUNT: z.preprocess(blankToUndefined, z.coerce.bigint().nonnegative().default(500n)),
  FAUCET_ADA_AMOUNT: z.preprocess(blankToUndefined, z.coerce.bigint().nonnegative().optional()),
  FAUCET_COOLDOWN_SECONDS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).optional(),
  ),
  FAUCET_CLAIMS_PER_IP: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).default(1)),
  STAKING_RATE_ESTIMATE_PCT: z.preprocess(
    blankToUndefined,
    z.coerce.number().min(0).max(100).default(2.1),
  ),
});

/** Where a project id points when INDEXER_URL is blank; the off-chain deploy applies the same rule. */
export const BLOCKFROST_URLS: Record<Exclude<Network, "devnet">, string> = {
  preview: "https://cardano-preview.blockfrost.io/api/v0",
  preprod: "https://cardano-preprod.blockfrost.io/api/v0",
};

export interface PriceUpdaterConfig {
  enabled: boolean;
  sources: ("coingecko" | "binance" | "kraken")[];
  refreshMs: number;
  moveBps: number;
  /** Devnet / offline: publish this fixed ADA price instead of fetching (deterministic). */
  fixedUsd: number | null;
  /**
   * The price admin's member key (PRICE_SIGNER_MNEMONIC) that signs propose and apply; there is no
   * fallback to the deployer key. Never logged, never sent to a browser.
   */
  mnemonic: string | null;
}

export interface KeeperConfig {
  enabled: boolean;
  intervalMs: number;
  minLovelace: bigint;
  mnemonic: string | null;
}

export interface FaucetConfig {
  /** Whole tUSDC per claim (0: no tUSDC). */
  usdcWhole: bigint;
  /** Lovelace per tADA claim (0: tADA only through the external testnet faucet). */
  adaLovelace: bigint;
  /** One claim per asset per address in this window; `claimsPerIp` per IP. */
  cooldownMs: number;
  claimsPerIp: number;
  /** Whether FAUCET_MNEMONIC is set (the key itself is read by the SDK, never kept here). */
  keyed: boolean;
}

/**
 * Devnet: 1,000 tADA and a minute between claims. Preview / preprod: no tADA from the faucet
 * wallet (people use the official Cardano testnet faucet) and 6 hours between tUSDC claims.
 */
export const FAUCET_DEFAULTS: Record<Network, { adaWhole: bigint; cooldownSeconds: number }> = {
  devnet: { adaWhole: 1000n, cooldownSeconds: 60 },
  preview: { adaWhole: 0n, cooldownSeconds: 6 * 3600 },
  preprod: { adaWhole: 0n, cooldownSeconds: 6 * 3600 },
};

export interface Config {
  network: Network;
  indexerUrl: string | undefined;
  blockfrostProjectId: string | undefined;
  port: number;
  frontendOrigin: string;
  dataDir: string;
  /** The deployment file, absolute or relative to the repo root: DEPLOYMENT_FILE or deployments/<network>.json. */
  deploymentFile: string;
  pollIntervalMs: number;
  /** How often stake accounts (rewards, pool, DRep, withdrawals) are re-read. */
  rewardsRefreshMs: number;
  /** How often the network staking yield is re-read (JOB-1); a short devnet epoch wants it faster. */
  stakingRefreshMs: number;
  logLevel: z.infer<typeof envSchema>["LOG_LEVEL"];
  stakingRateEstimatePct: number;
  defaultPool: string | null;
  priceUpdater: PriceUpdaterConfig;
  keeper: KeeperConfig;
  faucet: FaucetConfig;
}

/** Parses the environment. Throws with the offending keys, never their values. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // The key only (not a list index inside it), each once.
    const keys = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))].join(", ");
    throw new Error(`invalid environment: ${keys}`);
  }
  const e = parsed.data;
  const network = e.CARDANO_NETWORK;
  return {
    network,
    indexerUrl:
      e.INDEXER_URL ??
      (network !== "devnet" && e.BLOCKFROST_PROJECT_ID !== undefined
        ? BLOCKFROST_URLS[network]
        : undefined),
    blockfrostProjectId: e.BLOCKFROST_PROJECT_ID,
    port: e.BACKEND_PORT,
    frontendOrigin: e.FRONTEND_ORIGIN,
    dataDir: e.BACKEND_DATA_DIR,
    deploymentFile: e.DEPLOYMENT_FILE ?? `deployments/${network}.json`,
    pollIntervalMs: e.POLL_INTERVAL_MS,
    rewardsRefreshMs: e.REWARDS_REFRESH_MS,
    stakingRefreshMs: e.STAKING_REFRESH_MS,
    logLevel: e.LOG_LEVEL,
    stakingRateEstimatePct: e.STAKING_RATE_ESTIMATE_PCT,
    defaultPool: e.DEFAULT_POOL ?? null,
    priceUpdater: {
      // INTERFACES.md section 7: on by default on the devnet only.
      enabled: e.PRICE_UPDATER ?? network === "devnet",
      sources: e.PRICE_SOURCES,
      refreshMs: e.PRICE_REFRESH_MS,
      moveBps: e.PRICE_MOVE_BPS,
      fixedUsd: e.PRICE_FIXED_USD ?? null,
      // The price record's own admin key only (external review 2): never the deployer's, which
      // is the protocol admin and could change Settings.
      mnemonic: e.PRICE_SIGNER_MNEMONIC ?? null,
    },
    keeper: {
      enabled: e.KEEPER_ENABLED,
      intervalMs: e.KEEPER_INTERVAL_MS,
      minLovelace: e.KEEPER_MIN_LOVELACE,
      mnemonic: e.KEEPER_MNEMONIC ?? null,
    },
    faucet: {
      usdcWhole: e.FAUCET_USDC_AMOUNT,
      adaLovelace: (e.FAUCET_ADA_AMOUNT ?? FAUCET_DEFAULTS[network].adaWhole) * 1_000_000n,
      cooldownMs: (e.FAUCET_COOLDOWN_SECONDS ?? FAUCET_DEFAULTS[network].cooldownSeconds) * 1000,
      claimsPerIp: e.FAUCET_CLAIMS_PER_IP,
      keyed: e.FAUCET_MNEMONIC !== undefined,
    },
  };
}
