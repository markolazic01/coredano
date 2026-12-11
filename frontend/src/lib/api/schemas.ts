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
  // INTERFACES.md leaves `stake` untyped: a stake address or a Credential.
  lender: z.object({
    address: z.string(),
    stake: z.union([z.string(), credential]),
  }),
  principal: assetId,
  principalAmount: amount,
  repayAmount: amount,
  collateralLovelace: amount,
  durationMs: z.number().int().positive(),
  expiresAt: time,
  loanSizePct: z.number(),
  lenderAprPct: z.number(),
});

export const loanStatusSchema = z.enum([
  "active",
  "repay-window",
  "claimable",
  "repaid",
  "defaulted",
]);

export const loanViewSchema = offerViewSchema.extend({
  borrowerAddress: z.string(),
  openedAt: time,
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
  ok: z.literal(true),
  network: z.enum(["devnet", "preprod"]),
  tip: z.object({ slot: z.number(), time: z.union([z.string(), z.number()]) }),
});

// Only the parts of the deployment file the app reads.
export const configSchema = z.object({
  network: z.enum(["devnet", "preprod"]),
  yieldloan: z.object({ address: z.string() }),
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
  }),
  adaUsd: z.number().positive(),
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
export type Stats = z.output<typeof statsSchema>;
export type PricePoint = z.output<typeof adaPriceSchema>["points"][number];
export type YieldPoint = z.output<typeof stakingYieldSchema>["points"][number];
export type Rewards = z.output<typeof rewardsSchema>;
export type Health = z.output<typeof healthSchema>;
