// Response shapes from docs/v1/INTERFACES.md section 4. Amounts arrive as
// decimal strings in base units and become bigint; times are POSIX ms numbers.
import { z } from "zod";

const amount = z
  .string()
  .regex(/^\d+$/, "amount must be a decimal string")
  .transform((s) => BigInt(s));

const ms = z.number();

const utxoRef = z.object({
  txHash: z.string(),
  outputIndex: z.number().int().nonnegative(),
});

const assetId = z.object({ policyId: z.string(), assetName: z.string() });

export const networkSchema = z.enum(["devnet", "preview", "preprod"]);

/** GET /api/chain/tx-status/:hash (QA-5). */
export const txStatusSchema = z.object({ confirmed: z.boolean() });

/** INTERFACES.md section 3.1, `Phase`. */
export const phaseSchema = z.enum([
  "waiting",
  "expired",
  "running",
  "before-window",
  "repay-window",
  "grace",
  "claimable",
  "ended",
  "closed",
]);

export const actionIdSchema = z.enum([
  "take",
  "repay",
  "claim",
  "giveNotice",
  "setPayouts",
  "close",
  "withdraw",
  "changePool",
  "changeVote",
  "transfer",
]);

export const endSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("payBack") }),
  z.object({ kind: z.literal("keepLending"), until: ms }),
  z.object({ kind: z.literal("renewable") }),
]);

export const termsViewSchema = z.object({
  principal: z.object({
    policyId: z.string(),
    assetName: z.string(),
    ticker: z.string(),
    decimals: z.number().int().nonnegative(),
  }),
  principalAmount: amount,
  ratioBps: z.number().int().positive(),
  minCollateralLovelace: amount,
  termMs: z.number().int().positive(),
  termDays: z.number().nullable(),
  end: endSchema,
  rewardsTo: z.string().nullable(),
  proceedsTo: z.string().nullable(),
});

export const riskLabelSchema = z.enum(["safe", "balanced", "aggressive"]);

export const riskViewSchema = z.object({
  label: riskLabelSchema,
  defaultPct: z.number(),
  lossPa: z.number(),
  fallCoveredPct: z.number(),
  worstFallPct: z.number(),
});

export const stakeSummarySchema = z.object({
  scriptHash: z.string(),
  rewardAddress: z.string(),
  registered: z.boolean(),
  pool: z.string().nullable(),
  drep: z.string().nullable(),
  withdrawableLovelace: amount,
  earnedLovelace: amount,
  withdrawnLovelace: amount,
});

const sideActions = z.object({
  lender: z.array(actionIdSchema),
  borrower: z.array(actionIdSchema),
  anyone: z.array(actionIdSchema),
});

export const positionViewSchema = z.object({
  id: z.string(),
  state: z.enum(["offer", "active", "ended", "closed"]),
  phase: phaseSchema,
  outcome: z.enum(["repaid", "defaulted", "cancelled"]).nullable(),
  utxo: utxoRef.nullable(),
  terms: termsViewSchema,
  cycle: z.number().int().nonnegative(),
  expiresAt: ms.nullable(),
  collateralLovelace: amount.nullable(),
  openedAt: ms.nullable(),
  due: ms.nullable(),
  repayFrom: ms.nullable(),
  claimFrom: ms.nullable(),
  renewal: z.object({ nextPeriodEnd: ms, noticeBy: ms }).nullable(),
  clock: z
    .object({
      repayWindowMs: z.number(),
      graceMs: z.number(),
      noticeMs: z.number(),
    })
    .nullable(),
  holds: z.enum(["nothing", "proceeds", "collateral"]).nullable(),
  value: z.object({ lovelace: amount, principal: amount }),
  reserveLovelace: amount,
  units: z.object({
    state: z.string(),
    lender: z.string(),
    borrower: z.string().nullable(),
  }),
  holders: z.object({
    lender: z.string().nullable(),
    borrower: z.string().nullable(),
  }),
  stake: stakeSummarySchema,
  risk: riskViewSchema.nullable(),
  estYieldPct: z.number().nullable(),
  actions: sideActions,
  updatedAt: ms,
});

export const eventViewSchema = z.object({
  type: z.enum([
    "created",
    "taken",
    "repaid",
    "reposted",
    "claimed",
    "notice",
    "payouts",
    "closed",
    "withdrawn",
    "pool",
    "vote",
    "transferred",
  ]),
  txHash: z.string(),
  time: ms,
  cycle: z.number().int(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
});

export const positionDetailSchema = positionViewSchema.extend({
  events: z.array(eventViewSchema),
});

export const priceViewSchema = z.object({
  num: amount,
  den: amount,
  asOf: ms,
  adaPrice: z.number(),
  ageMs: z.number(),
  fresh: z.boolean(),
  maxAgeMs: z.number(),
  pending: z.object({ num: amount, den: amount, applyAt: ms }).nullable(),
  source: z.literal("protocol"),
});

export const offerRowSchema = positionViewSchema.extend({
  quote: z.object({ collateralLovelace: amount, priceAsOf: ms }).nullable(),
});

export const offersSchema = z.object({
  offers: z.array(offerRowSchema),
  price: priceViewSchema.nullable(),
  syncing: z.boolean(),
});

export const positionsSchema = z.object({
  positions: z.array(positionViewSchema),
  next: z.string().nullable(),
  syncing: z.boolean(),
});

export const stakeDetailSchema = stakeSummarySchema.extend({
  perEpoch: z.array(z.object({ epoch: z.number().int(), lovelace: amount })),
  withdrawals: z.array(
    z.object({
      txHash: z.string(),
      time: ms,
      lovelace: amount,
      treasuryLovelace: amount,
    }),
  ),
  firstRewardEpoch: z.number().int().nullable(),
});

export const portfolioItemSchema = z.object({
  side: z.enum(["lender", "borrower"]),
  unit: z.string(),
  heldBy: z.string(),
  positionId: z.string(),
  cycle: z.number().int().nullable(),
  current: z.boolean(),
  position: positionViewSchema,
});

export const portfolioSchema = z.object({
  items: z.array(portfolioItemSchema),
  syncing: z.boolean(),
});

export const poolsSchema = z.object({
  pools: z.array(
    z.object({
      id: z.string(),
      hex: z.string(),
      ticker: z.string().nullable(),
    }),
  ),
});

export const statsSchema = z.object({
  offeredPrincipal: amount,
  lockedLovelace: amount,
  activeLoans: z.number().int(),
  repaidLoans: z.number().int(),
  defaultedLoans: z.number().int(),
  treasuryLovelace: amount,
  syncing: z.boolean(),
});

export const healthSchema = z.object({
  ok: z.boolean(),
  network: networkSchema,
  tip: z
    .object({ slot: z.number(), time: z.union([z.string(), z.number()]) })
    .nullable(),
  indexer: z
    .object({
      state: z.enum(["idle", "starting", "synced", "stale", "error"]),
      lagMs: z.number().nullable().optional(),
    })
    .optional(),
  priceUpdater: z
    .object({
      state: z.enum(["off", "ok", "error"]),
      lastRunAt: ms.nullable().optional(),
      lastError: z.string().nullable().optional(),
    })
    .optional(),
});

const fraction = z.object({ num: amount, den: amount });

export const settingsViewSchema = z.object({
  version: z.number(),
  principal: assetId,
  minPrincipal: amount,
  minDurationMs: z.number(),
  maxDurationMs: z.number(),
  feeFixedPpm: z.number(),
  feePerYearPpm: z.number(),
  repayWindowMs: z.number(),
  graceMs: z.number(),
  maxValidityMs: z.number(),
  treasuryAddress: z.string(),
  paused: z.boolean(),
  minRatioBps: z.number(),
  maxRatioBps: z.number(),
  priceNft: assetId,
  maxPriceAgeMs: z.number(),
  minPrice: fraction,
  maxPrice: fraction,
  noticeMs: z.number(),
  treasuryShareBps: z.number(),
});

export const riskRowSchema = z.object({
  ratioBps: z.number().int(),
  termDays: z.number().int(),
  label: riskLabelSchema,
  defaultPct: z.number(),
  lossPa: z.number(),
  fallCoveredPct: z.number(),
  worstFallPct: z.number(),
});

/**
 * The deployment file (INTERFACES.md section 2). The app reads only the loan
 * address and the principal; the SDK gets the whole object, so the rest passes through.
 */
export const deploymentSchema = z.looseObject({
  network: networkSchema,
  loan: z.looseObject({ address: z.string() }),
  principal: z.object({
    policyId: z.string(),
    assetName: z.string(),
    ticker: z.string(),
    decimals: z.number().int().nonnegative(),
  }),
});

export const configSchema = z
  .object({
    network: networkSchema,
    dayMs: z.number().positive(),
    deployment: deploymentSchema,
    settings: settingsViewSchema,
    presets: z.object({
      termDays: z.array(z.number().int().positive()),
      ratioBps: z.array(z.number().int().positive()),
    }),
    risk: z.array(riskRowSchema),
    stakingRateEstimatePct: z.number(),
    epochLengthMs: z.number(),
    explorerUrl: z.string().nullable(),
  })
  // The principal is read everywhere; lift it to the top.
  .transform((c) => ({ ...c, principal: c.deployment.principal }));

export const txHashSchema = z.object({ txHash: z.string() });

/** GET /api/faucet (INTERFACES.md 4.2): what each test asset gives on this network. */
const faucetAsset = z.object({
  amount,
  available: z.boolean(),
  nextClaimAt: ms.nullable(),
});
export const faucetStatusSchema = z.object({
  network: z.string(),
  enabled: z.boolean(),
  cooldownSeconds: z.number(),
  usdc: faucetAsset.extend({ ticker: z.string(), decimals: z.number().int() }),
  ada: faucetAsset.extend({ externalUrl: z.string().nullable() }),
});
export type FaucetStatus = z.output<typeof faucetStatusSchema>;
export type FaucetAsset = "usdc" | "ada";
/** POST /api/faucet */
export const faucetClaimSchema = z.object({
  asset: z.enum(["usdc", "ada"]),
  txHash: z.string(),
  amount,
});
export const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export type Phase = z.output<typeof phaseSchema>;
export type ActionId = z.output<typeof actionIdSchema>;
export type EndOfTerm = z.output<typeof endSchema>;
export type TermsView = z.output<typeof termsViewSchema>;
export type RiskLabel = z.output<typeof riskLabelSchema>;
export type RiskView = z.output<typeof riskViewSchema>;
export type RiskRow = z.output<typeof riskRowSchema>;
export type StakeSummary = z.output<typeof stakeSummarySchema>;
export type StakeDetail = z.output<typeof stakeDetailSchema>;
export type PositionView = z.output<typeof positionViewSchema>;
export type PositionDetail = z.output<typeof positionDetailSchema>;
export type EventView = z.output<typeof eventViewSchema>;
export type PriceView = z.output<typeof priceViewSchema>;
export type OfferRow = z.output<typeof offerRowSchema>;
export type Offers = z.output<typeof offersSchema>;
export type PortfolioItem = z.output<typeof portfolioItemSchema>;
export type Portfolio = z.output<typeof portfolioSchema>;
export type Pool = z.output<typeof poolsSchema>["pools"][number];
export type Stats = z.output<typeof statsSchema>;
export type Health = z.output<typeof healthSchema>;
export type AppConfig = z.output<typeof configSchema>;
export type SettingsView = z.output<typeof settingsViewSchema>;
export type Network = z.output<typeof networkSchema>;
