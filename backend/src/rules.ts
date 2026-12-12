// The time and money rules a view needs, straight from spec/v1.md sections 4.1 and 12 and
// INTERFACES.md section 3.2. Pure: the API computes phases and actions without a chain call.
// test/sdk-contract.test.ts compares these with the built SDK when it is present.
import type {
  ActionId,
  ActiveDatum,
  LoanTerms,
  Phase,
  PositionDatum,
  PriceRecord,
} from "./domain.js";

/**
 * The least lovelace an Offer holds (SM-C06; the SDK's `MIN_RESERVE_LOVELACE`, the loan
 * validator's `min_reserve`). An offer holding less could be taken but never repaid: Repay must
 * leave exactly the reserve in the larger Ended output (external review 2, item 1).
 */
export const MIN_RESERVE_LOVELACE = 3_000_000n;

/** An offer the market may list: the loan it opens can always be repaid (SM-C06). */
export function isRepayable(reserveLovelace: bigint): boolean {
  return reserveLovelace >= MIN_RESERVE_LOVELACE;
}

/** spec 4.1 "Due date" and the Phase comments of INTERFACES.md 3.1. */
export function phaseOf(d: PositionDatum, now: number): Phase {
  switch (d.state) {
    case "offer":
      return now < d.expiresAt ? "waiting" : "expired";
    case "ended":
      return "ended";
    case "active": {
      if (d.due === null) return "running";
      if (now < d.due - d.clock.repayWindowMs) return "before-window";
      if (now < d.due) return "repay-window";
      if (now < d.due + d.clock.graceMs) return "grace";
      return "claimable";
    }
  }
}

/** `[due - repay_window_ms, due + grace_ms)`, null without a due date (Renewable, no notice). */
export function repayWindow(d: PositionDatum): { from: number; to: number } | null {
  if (d.state !== "active" || d.due === null) return null;
  return { from: d.due - d.clock.repayWindowMs, to: d.due + d.clock.graceMs };
}

/** ClaimDefault is allowed from `due + grace_ms` (inclusive). */
export function claimFrom(d: PositionDatum): number | null {
  return repayWindow(d)?.to ?? null;
}

/**
 * A Renewable loan without notice: the next period end after `now` (period k ends at
 * `opened_at + k × term_ms`, spec 4.1) and the last moment a notice still makes that period end
 * the due date (`period end − notice_ms`, spec 12.6). `noticeBy` in the past means a notice now
 * lands on the following period end.
 */
export function renewal(
  d: PositionDatum,
  now: number,
): { nextPeriodEnd: number; noticeBy: number } | null {
  if (d.state !== "active" || d.terms.end.kind !== "renewable" || d.due !== null) return null;
  const elapsed = Math.max(0, now - d.openedAt);
  const k = Math.floor(elapsed / d.terms.termMs) + 1;
  const nextPeriodEnd = d.openedAt + k * d.terms.termMs;
  return { nextPeriodEnd, noticeBy: nextPeriodEnd - d.clock.noticeMs };
}

/** What GiveNotice with validity upper bound `upper` sets `due` to (spec 12.6). */
export function noticeDue(d: ActiveDatum, upper: number): number {
  const earliest = upper + d.clock.noticeMs;
  const k = Math.max(1, Math.ceil((earliest - d.openedAt) / d.terms.termMs));
  return d.openedAt + k * d.terms.termMs;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * spec 4.1 Take: `max(min_collateral_lovelace, ceil(principal × ratio_bps × 1e6 × den /
 * (10000 × num)))`. The price is principal units per ADA.
 */
export function collateralFor(terms: LoanTerms, price: Pick<PriceRecord, "num" | "den">): bigint {
  if (price.num <= 0n || price.den <= 0n) throw new RangeError("price must be positive");
  const byPrice = ceilDiv(
    terms.principalAmount * BigInt(terms.ratioBps) * 1_000_000n * price.den,
    10_000n * price.num,
  );
  return byPrice > terms.minCollateralLovelace ? byPrice : terms.minCollateralLovelace;
}

/** `termMs` as a whole number of network days, else null (INTERFACES.md 4.1 TermsView). */
export function termDays(termMs: number, dayMs: number): number | null {
  const days = termMs / dayMs;
  return Number.isInteger(days) && days > 0 ? days : null;
}

export interface ActionContext {
  /** Settings `paused`: blocks only Create and Take (SM-G05, EC-13). Null when unknown. */
  paused: boolean | null;
  /** The stake account's withdrawable balance; a withdrawal is offered only when > 0. */
  withdrawableLovelace: bigint;
}

export interface Actions {
  /** What the lender token's holder may do because of that token. */
  lender: ActionId[];
  /** What the current borrower token's holder may do because of that token. */
  borrower: ActionId[];
  /** What anyone may do, token or not. A holder's buttons are `anyone` plus their side's list. */
  anyone: ActionId[];
}

const NONE: Actions = { lender: [], borrower: [], anyone: [] };

/**
 * The actions possible now (spec 4.1 transitions, 4.2 stake powers, STATE_MACHINES.md 1.3).
 * `closed` (state token burned) has none.
 */
export function actionsOf(d: PositionDatum | null, now: number, ctx: ActionContext): Actions {
  if (d === null) return NONE;
  const phase = phaseOf(d, now);
  const lender: ActionId[] = [];
  const borrower: ActionId[] = [];
  const anyone: ActionId[] = [];
  const withdrawable = ctx.withdrawableLovelace > 0n;
  // spec 3: rewards_to None follows the lender token; Some(a) lets anyone withdraw to a.
  if (withdrawable) (d.terms.rewardsTo === null ? lender : anyone).push("withdraw");

  switch (d.state) {
    case "offer":
      if (phase === "waiting" && ctx.paused !== true) anyone.push("take");
      lender.push("setPayouts", "close", "changePool", "transfer");
      break;
    case "active": {
      const repayable = phase === "repay-window" || phase === "grace";
      const noticeable = d.terms.end.kind === "renewable" && d.due === null;
      if (repayable) borrower.push("repay");
      if (noticeable) borrower.push("giveNotice");
      borrower.push("changeVote", "transfer");
      if (phase === "claimable") (d.terms.proceedsTo === null ? lender : anyone).push("claim");
      if (noticeable) lender.push("giveNotice");
      // SM-P04 (SEC-01): a dated loan's payouts freeze once its repay window opens.
      if (d.due === null || phase === "before-window") lender.push("setPayouts");
      lender.push("changePool", "transfer");
      break;
    }
    case "ended":
      lender.push("setPayouts", "close", "changePool", "transfer");
      break;
  }
  return { lender, borrower, anyone };
}
