// INTERFACES.md section 4, as strict zod schemas: every route test checks its response against
// these, so a field added, renamed or retyped fails a test.
import { z } from "zod";

const amount = z.string().regex(/^\d+$/);
const ms = z.number().int();
const hex = z.string().regex(/^[0-9a-f]*$/);
const actionId = z.enum([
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
const phase = z.enum([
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

export const termsViewSchema = z.strictObject({
  principal: z.strictObject({
    policyId: hex.length(56),
    assetName: hex,
    ticker: z.string(),
    decimals: z.number().int(),
  }),
  principalAmount: amount,
  ratioBps: z.number().int(),
  minCollateralLovelace: amount,
  termMs: ms,
  termDays: z.number().int().nullable(),
  end: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("payBack") }),
    z.strictObject({ kind: z.literal("keepLending"), until: ms }),
    z.strictObject({ kind: z.literal("renewable") }),
  ]),
  rewardsTo: z.string().nullable(),
  proceedsTo: z.string().nullable(),
});

export const riskViewSchema = z.strictObject({
  label: z.enum(["safe", "balanced", "aggressive"]),
  defaultPct: z.number(),
  lossPa: z.number(),
  fallCoveredPct: z.number(),
  worstFallPct: z.number(),
});

export const stakeSummarySchema = z.strictObject({
  scriptHash: hex.length(56),
  rewardAddress: z.string().startsWith("stake_test1"),
  registered: z.boolean(),
  pool: z.string().nullable(),
  drep: z.string().nullable(),
  withdrawableLovelace: amount,
  earnedLovelace: amount,
  withdrawnLovelace: amount,
});

export const positionViewSchema = z.strictObject({
  id: hex.length(56),
  state: z.enum(["offer", "active", "ended", "closed"]),
  phase,
  outcome: z.enum(["repaid", "defaulted", "cancelled"]).nullable(),
  utxo: z.strictObject({ txHash: hex.length(64), outputIndex: z.number().int() }).nullable(),
  terms: termsViewSchema,
  cycle: z.number().int(),
  expiresAt: ms.nullable(),
  collateralLovelace: amount.nullable(),
  openedAt: ms.nullable(),
  due: ms.nullable(),
  repayFrom: ms.nullable(),
  claimFrom: ms.nullable(),
  renewal: z.strictObject({ nextPeriodEnd: ms, noticeBy: ms }).nullable(),
  clock: z.strictObject({ repayWindowMs: ms, graceMs: ms, noticeMs: ms }).nullable(),
  holds: z.enum(["nothing", "proceeds", "collateral"]).nullable(),
  value: z.strictObject({ lovelace: amount, principal: amount }),
  reserveLovelace: amount,
  units: z.strictObject({ state: hex, lender: hex, borrower: hex.nullable() }),
  holders: z.strictObject({ lender: z.string().nullable(), borrower: z.string().nullable() }),
  stake: stakeSummarySchema,
  risk: riskViewSchema.nullable(),
  estYieldPct: z.number().nullable(),
  actions: z.strictObject({
    lender: z.array(actionId),
    borrower: z.array(actionId),
    anyone: z.array(actionId),
  }),
  updatedAt: ms,
});

export const eventViewSchema = z.strictObject({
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
  txHash: hex.length(64),
  time: ms,
  cycle: z.number().int(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
});

export const priceViewSchema = z.strictObject({
  num: amount,
  den: amount,
  asOf: ms,
  adaPrice: z.number(),
  ageMs: ms,
  fresh: z.boolean(),
  maxAgeMs: ms,
  pending: z.strictObject({ num: amount, den: amount, applyAt: ms }).nullable(),
  source: z.literal("protocol"),
});

export const offerRowSchema = positionViewSchema.extend({
  quote: z.strictObject({ collateralLovelace: amount, priceAsOf: ms }).nullable(),
});

export const offersSchema = z.strictObject({
  offers: z.array(offerRowSchema),
  price: priceViewSchema.nullable(),
  syncing: z.boolean(),
});

export const positionsSchema = z.strictObject({
  positions: z.array(positionViewSchema),
  next: z.string().nullable(),
  syncing: z.boolean(),
});

export const positionDetailSchema = positionViewSchema.extend({ events: z.array(eventViewSchema) });

export const stakeDetailSchema = stakeSummarySchema.extend({
  perEpoch: z.array(z.strictObject({ epoch: z.number().int(), lovelace: amount })),
  withdrawals: z.array(
    z.strictObject({
      txHash: hex.length(64),
      time: ms,
      lovelace: amount,
      treasuryLovelace: amount,
    }),
  ),
  firstRewardEpoch: z.number().int().nullable(),
});

export const portfolioSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      side: z.enum(["lender", "borrower"]),
      unit: hex,
      heldBy: z.string(),
      positionId: hex.length(56),
      cycle: z.number().int().nullable(),
      current: z.boolean(),
      position: positionViewSchema,
    }),
  ),
  syncing: z.boolean(),
});

export const poolsSchema = z.strictObject({
  pools: z.array(
    z.strictObject({
      id: z.string().startsWith("pool1"),
      hex: hex.length(56),
      ticker: z.string().nullable(),
    }),
  ),
});

export const riskRowSchema = riskViewSchema.extend({
  ratioBps: z.number().int(),
  termDays: z.number().int(),
});

export const configSchema = z.strictObject({
  network: z.enum(["devnet", "preview", "preprod"]),
  dayMs: ms,
  deployment: z.object({ version: z.literal(1) }).loose(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  presets: z.strictObject({
    termDays: z.array(z.number().int()),
    ratioBps: z.array(z.number().int()),
  }),
  risk: z.array(riskRowSchema),
  stakingRateEstimatePct: z.number(),
  epochLengthMs: ms,
  explorerUrl: z.string().nullable(),
});

export const errorSchema = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string() }),
});

export const statsSchema = z.strictObject({
  offeredPrincipal: amount,
  lockedLovelace: amount,
  activeLoans: z.number().int(),
  repaidLoans: z.number().int(),
  defaultedLoans: z.number().int(),
  treasuryLovelace: amount,
  syncing: z.boolean(),
});

export const healthSchema = z.strictObject({
  ok: z.boolean(),
  network: z.enum(["devnet", "preview", "preprod"]),
  tip: z.strictObject({ slot: z.number().int(), time: ms }).nullable(),
  indexer: z.strictObject({
    state: z.enum(["idle", "starting", "synced", "stale", "error"]),
    reason: z.enum(["no_chain", "no_sdk", "not_deployed"]).nullable(),
    lastSyncAt: ms.nullable(),
    lagMs: z.number().int().nonnegative().nullable(),
    lastError: z.string().nullable(),
    skipped: z.number().int().nonnegative(),
    undecodable: z.number().int().nonnegative(),
    resets: z.number().int().nonnegative(),
  }),
  priceUpdater: z.strictObject({
    state: z.enum(["off", "ok", "error"]),
    lastRunAt: ms.nullable(),
    lastError: z.string().nullable(),
  }),
});

const faucetAsset = z.strictObject({
  amount,
  available: z.boolean(),
  nextClaimAt: ms.nullable(),
});
export const faucetStatusSchema = z.strictObject({
  network: z.string(),
  enabled: z.boolean(),
  cooldownSeconds: z.number().int().positive(),
  usdc: faucetAsset.extend({ ticker: z.string(), decimals: z.number().int() }),
  ada: faucetAsset.extend({ externalUrl: z.url().nullable() }),
});
export const faucetClaimSchema = z.strictObject({
  asset: z.enum(["usdc", "ada"]),
  txHash: hex.length(64),
  amount,
});
