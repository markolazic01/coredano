// INTERFACES.md section 4, as zod schemas: every route test checks its response against these.
import { z } from "zod";

const amount = z.string().regex(/^\d+$/);
const isoTime = z.iso.datetime();
const hex = z.string().regex(/^[0-9a-f]*$/);

export const offerViewSchema = z.strictObject({
  name: hex.length(64),
  utxo: z.strictObject({ txHash: hex.length(64), outputIndex: z.number().int() }),
  lender: z.strictObject({
    address: z.string(),
    stake: z.strictObject({ type: z.enum(["key", "script"]), hash: hex.length(56) }),
  }),
  principal: z.strictObject({ policyId: hex.length(56), assetName: hex }),
  principalAmount: amount,
  repayAmount: amount,
  collateralLovelace: amount,
  durationMs: z.number().int(),
  expiresAt: isoTime.nullable(),
  closedAt: isoTime.nullable(),
  status: z.enum(["open", "expired", "cancelled"]),
  loanSizePct: z.number().nullable(),
  lenderAprPct: z.number().nullable(),
});

export const loanViewSchema = offerViewSchema.extend({
  borrowerAddress: z.string(),
  openedAt: isoTime.nullable(),
  repayFrom: isoTime,
  defaultFrom: isoTime,
  status: z.enum(["active", "repay-window", "claimable", "repaid", "defaulted"]),
  rewardsEarnedLovelace: amount,
});

export const eventSchema = z.strictObject({
  type: z.enum(["created", "cancelled", "accepted", "repaid", "claimed"]),
  txHash: z.string(),
  time: isoTime,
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
  uniqueLenders: z.number().int(),
  syncing: z.boolean(),
});

export const healthSchema = z.strictObject({
  ok: z.boolean(),
  network: z.enum(["devnet", "preprod"]),
  tip: z.strictObject({ slot: z.number().int(), time: isoTime }).nullable(),
  indexer: z.strictObject({
    state: z.enum(["idle", "starting", "synced", "stale", "error"]),
    reason: z.enum(["no_chain", "no_sdk", "not_deployed"]).nullable(),
    lastSyncAt: isoTime.nullable(),
    lagMs: z.number().int().nonnegative().nullable(),
    lastError: z.string().nullable(),
    skipped: z.number().int().nonnegative(),
    undecodable: z.number().int().nonnegative(),
    resets: z.number().int().nonnegative(),
  }),
});
