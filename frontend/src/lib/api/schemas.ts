// Response shapes from docs/stage1/INTERFACES.md section 4. Amounts arrive as
// decimal strings in base units and become bigint; ISO times become POSIX ms.
import { z } from "zod";

const amount = z
  .string()
  .regex(/^\d+$/, "amount must be a decimal string")
  .transform((s) => BigInt(s));

const time = z.iso.datetime({ offset: true }).transform((s) => Date.parse(s));

const utxoRef = z.object({
  txHash: z.string(),
  outputIndex: z.number().int().nonnegative(),
});

const assetId = z.object({ policyId: z.string(), assetName: z.string() });

const credential = z.object({
  type: z.enum(["key", "script"]),
  hash: z.string(),
});

export const offerViewSchema = z.object({
  name: z.string(),
  utxo: utxoRef,
  // INTERFACES.md section 4: the lender's stake is always a Credential.
  lender: z.object({ address: z.string(), stake: credential }),
  principal: assetId,
  principalAmount: amount,
  repayAmount: amount,
  collateralLovelace: amount,
  durationMs: z.number().int().positive(),
  // null until the indexer has seen the offer, or the backend knows a price / staking yield
  expiresAt: time.nullable(),
  loanSizePct: z.number().nullable(),
  lenderAprPct: z.number().nullable(),
  // LC-09 (additive): open | expired | cancelled | accepted; absent on older backends
  status: z.enum(["open", "expired", "cancelled", "accepted"]).optional(),
});

export const loanStatusSchema = z.enum([
  "active",
  "repay-window",
  "claimable",
  "repaid",
  "defaulted",
]);

export const loanViewSchema = offerViewSchema.omit({ status: true }).extend({
  borrowerAddress: z.string(),
  openedAt: time.nullable(),
  repayFrom: time,
  defaultFrom: time,
  status: loanStatusSchema,
  rewardsEarnedLovelace: amount,
});

export const eventSchema = z.object({
  type: z.enum(["created", "cancelled", "accepted", "repaid", "claimed"]),
  txHash: z.string(),
  time,
});

export const healthSchema = z.object({
  // true only while the indexer is synced (INTERFACES.md section 4)
  ok: z.boolean(),
  network: z.enum(["devnet", "preprod"]),
  // null before the indexer's first sync
  tip: z
    .object({ slot: z.number(), time: z.union([z.string(), z.number()]) })
    .nullable(),
  // API-1: the indexer's own state (IndexerReport), so the app can say "catching up"
  indexer: z
    .object({
      state: z.enum(["idle", "starting", "synced", "stale", "error"]),
      lagMs: z.number().nullable().optional(),
    })
    .optional(),
});

// The deployment file (INTERFACES.md section 2); the SDK builders need all of it.
export const configSchema = z.object({
  network: z.enum(["devnet", "preprod"]),
  deployedAt: z.string(),
  yieldloan: z.object({
    scriptHash: z.string(),
    address: z.string(),
    referenceScript: utxoRef,
  }),
  settings: z.object({
    policyId: z.string(),
    tokenName: z.string(),
    utxo: utxoRef,
  }),
  principal: z.object({
    policyId: z.string(),
    assetName: z.string(),
    ticker: z.string(),
    decimals: z.number().int().nonnegative(),
  }),
  params: z.object({
    minDurationMs: z.number(),
    maxDurationMs: z.number(),
    repayWindowMs: z.number(),
    graceMs: z.number(),
    feeFixedPpm: z.number(),
    feePerYearPpm: z.number(),
    minPrincipal: z.number(),
    // INTERFACES.md section 2: the widest accept validity range (optional)
    maxValidityMs: z.number().optional(),
  }),
  // UX_SPEC.md section 3 (additive): new loans paused by the Settings admin
  paused: z.boolean().optional(),
  // null when the backend has never fetched a price (offline first run)
  adaUsd: z.number().positive().nullable(),
});

export const offersSchema = z.object({ offers: z.array(offerViewSchema) });
export const loansSchema = z.object({
  asBorrower: z.array(loanViewSchema),
  asLender: z.array(loanViewSchema),
});
export const positionSchema = z.union([
  loanViewSchema.extend({ events: z.array(eventSchema) }),
  offerViewSchema.extend({ events: z.array(eventSchema) }),
]);
export const statsSchema = z.object({
  offeredPrincipal: amount,
  lockedLovelace: amount,
  activeLoans: z.number().int(),
  repaidLoans: z.number().int(),
  defaultedLoans: z.number().int(),
  uniqueLenders: z.number().int(),
});
export const adaPriceSchema = z.object({
  points: z.array(
    z.object({ t: z.union([time, z.number()]), usd: z.number() }),
  ),
});
export const stakingYieldSchema = z.object({
  points: z.array(z.object({ epoch: z.number().int(), apyPct: z.number() })),
});
export const rewardsSchema = z.object({
  totalLovelace: amount,
  perEpoch: z.array(z.object({ epoch: z.number().int(), lovelace: amount })),
});
export const txHashSchema = z.object({ txHash: z.string() });
export const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export type OfferView = z.output<typeof offerViewSchema>;
export type LoanView = z.output<typeof loanViewSchema>;
export type LoanStatus = z.output<typeof loanStatusSchema>;
export type PositionView = z.output<typeof positionSchema>;
export type AppConfig = z.output<typeof configSchema>;
/** A config with a known ADA price; the borrow and lend forms need one. */
export type PricedConfig = AppConfig & { adaUsd: number };
export type Stats = z.output<typeof statsSchema>;
export type PricePoint = z.output<typeof adaPriceSchema>["points"][number];
export type YieldPoint = z.output<typeof stakingYieldSchema>["points"][number];
export type Rewards = z.output<typeof rewardsSchema>;
export type Health = z.output<typeof healthSchema>;
