import type { Deployment } from "./deployment.js";
import type { EventRow, PositionRow } from "./store.js";

export const YEAR_MS = 31_536_000_000;
const LOVELACE_PER_ADA = 1_000_000;

export interface ViewContext {
  now: number;
  deployment: Deployment;
  /** Latest ADA price, null when no price has ever been fetched. */
  adaUsd: number | null;
  /** Latest network staking yield, null before the first epoch is known. */
  stakingApyPct: number | null;
}

export type LoanStatus = "active" | "repay-window" | "claimable" | "repaid" | "defaulted";
/**
 * An offer row's state (LC-09). An accepted offer is no longer an offer row: the same name is
 * served as a LoanView, whose status says where the loan is.
 */
export type OfferStatus = "open" | "expired" | "cancelled";

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const round2 = (x: number) => Math.round(x * 100) / 100;

function principalUsd(ctx: ViewContext, amount: string): number {
  // tUSDC is a dollar stablecoin: one whole unit is one dollar.
  return Number(amount) / 10 ** ctx.deployment.principal.decimals;
}

function collateralUsd(row: PositionRow, adaUsd: number): number {
  return (Number(row.collateralLovelace) / LOVELACE_PER_ADA) * adaUsd;
}

/** Principal as a share of the collateral's value at today's price, in percent. */
export function loanSizePct(row: PositionRow, ctx: ViewContext): number | null {
  if (ctx.adaUsd === null) return null;
  const collateral = collateralUsd(row, ctx.adaUsd);
  if (collateral === 0) return null;
  return round2((principalUsd(ctx, row.principalAmount) / collateral) * 100);
}

/**
 * The lender's yearly return on the principal: the collateral's staking rewards (the protocol's
 * interest, spec Overview) plus any premium of `repay_amount` over `principal_amount`.
 */
export function lenderAprPct(row: PositionRow, ctx: ViewContext): number | null {
  if (ctx.adaUsd === null || ctx.stakingApyPct === null || row.durationMs <= 0) return null;
  const principal = principalUsd(ctx, row.principalAmount);
  if (principal === 0) return null;
  const rewards = collateralUsd(row, ctx.adaUsd) * (ctx.stakingApyPct / 100);
  const premium = (principalUsd(ctx, row.repayAmount) - principal) * (YEAR_MS / row.durationMs);
  return round2(((rewards + premium) / principal) * 100);
}

/**
 * When the loan started: the accept transaction's block time, stored at index time (LC-08), so a
 * later change of grace_ms can't move it.
 */
export function openedAt(row: PositionRow): number | null {
  return row.kind === "active" ? row.openedAt : null;
}

export function offerStatus(row: PositionRow, now: number): OfferStatus {
  if (row.closedAs !== null) return "cancelled";
  return row.expiresAt !== null && now >= row.expiresAt ? "expired" : "open";
}

export function loanStatus(row: PositionRow, now: number): LoanStatus {
  if (row.closedAs === "repaid") return "repaid";
  if (row.closedAs === "claimed") return "defaulted";
  if (row.defaultFrom !== null && now >= row.defaultFrom) return "claimable";
  if (row.repayFrom !== null && now >= row.repayFrom) return "repay-window";
  return "active";
}

/** An estimate: the network staking yield applied to the collateral for the time it was locked. */
export function rewardsEarnedLovelace(row: PositionRow, ctx: ViewContext): string {
  const start = openedAt(row);
  if (start === null || ctx.stakingApyPct === null) return "0";
  const end = Math.min(row.closedAt ?? ctx.now, ctx.now);
  const elapsed = Math.max(0, end - start);
  const lovelace = Number(row.collateralLovelace) * (ctx.stakingApyPct / 100) * (elapsed / YEAR_MS);
  return Math.floor(lovelace).toString();
}

function positionFields(row: PositionRow, ctx: ViewContext) {
  return {
    name: row.name,
    utxo: { txHash: row.txHash, outputIndex: row.outputIndex },
    lender: { address: row.lenderAddress, stake: row.lenderStake },
    principal: { policyId: row.principalPolicy, assetName: row.principalName },
    principalAmount: row.principalAmount,
    repayAmount: row.repayAmount,
    collateralLovelace: row.collateralLovelace,
    durationMs: row.durationMs,
    expiresAt: iso(row.expiresAt),
    closedAt: iso(row.closedAt),
    loanSizePct: loanSizePct(row, ctx),
    lenderAprPct: lenderAprPct(row, ctx),
  };
}

export function offerView(row: PositionRow, ctx: ViewContext) {
  return { ...positionFields(row, ctx), status: offerStatus(row, ctx.now) };
}

export function loanView(row: PositionRow, ctx: ViewContext) {
  return {
    ...positionFields(row, ctx),
    borrowerAddress: row.borrowerAddress,
    openedAt: iso(openedAt(row)),
    repayFrom: iso(row.repayFrom),
    defaultFrom: iso(row.defaultFrom),
    status: loanStatus(row, ctx.now),
    rewardsEarnedLovelace: rewardsEarnedLovelace(row, ctx),
  };
}

export function eventView(e: EventRow) {
  return { type: e.type, txHash: e.txHash, time: new Date(e.time).toISOString() };
}
