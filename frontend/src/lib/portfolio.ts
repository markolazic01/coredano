// Portfolio (UX_SPEC.md section 4): a loan's phase from the clock, not from the
// last fetch (LOAN-1), and the four sections it lands in.
import type { LoanView, OfferView } from "./api/schemas";

/** Repay is refused this close to default_from: the tx's validity must end before it (spec/yieldloan.md, Repay). */
export const REPAY_MARGIN_MS = 10_000;

export type LoanPhase =
  | "before-window"
  | "window-open"
  /** inside the margin before default_from: too late to send a repay safely */
  | "closing"
  | "claimable"
  | "repaid"
  | "defaulted";

export function loanPhase(
  loan: Pick<LoanView, "status" | "repayFrom" | "defaultFrom">,
  now: number,
): LoanPhase {
  if (loan.status === "repaid") return "repaid";
  if (loan.status === "defaulted") return "defaulted";
  if (now < loan.repayFrom) return "before-window";
  if (now < loan.defaultFrom - REPAY_MARGIN_MS) return "window-open";
  if (now < loan.defaultFrom) return "closing";
  return "claimable";
}

export type Card =
  | { kind: "borrow"; loan: LoanView; phase: LoanPhase }
  | { kind: "lend"; loan: LoanView; phase: LoanPhase }
  | { kind: "offer"; offer: OfferView; expired: boolean };

export interface Sections {
  needsAction: Card[];
  borrowing: Card[];
  lending: Card[];
  history: Card[];
}

export const HISTORY_LIMIT = 20;

export function portfolioSections(
  data: { asBorrower: LoanView[]; asLender: LoanView[]; offers: OfferView[] },
  now: number,
): Sections {
  const s: Sections = {
    needsAction: [],
    borrowing: [],
    lending: [],
    history: [],
  };
  for (const loan of data.asBorrower) {
    const phase = loanPhase(loan, now);
    const card: Card = { kind: "borrow", loan, phase };
    if (phase === "repaid" || phase === "defaulted") s.history.push(card);
    else if (phase === "window-open") s.needsAction.push(card);
    else s.borrowing.push(card);
  }
  for (const loan of data.asLender) {
    const phase = loanPhase(loan, now);
    const card: Card = { kind: "lend", loan, phase };
    if (phase === "repaid" || phase === "defaulted") s.history.push(card);
    else if (phase === "claimable") s.needsAction.push(card);
    else s.lending.push(card);
  }
  for (const offer of data.offers) {
    const expired = offer.expiresAt !== null && offer.expiresAt <= now;
    (expired ? s.needsAction : s.lending).push({
      kind: "offer",
      offer,
      expired,
    });
  }
  const closedAt = (c: Card) => (c.kind === "offer" ? 0 : c.loan.defaultFrom);
  s.history = s.history
    .sort((a, b) => closedAt(b) - closedAt(a))
    .slice(0, HISTORY_LIMIT);
  return s;
}

/** The next repay window to open among the borrower's loans, if any. */
export function nextWindow(asBorrower: LoanView[], now: number): number | null {
  const next = asBorrower
    .filter((l) => loanPhase(l, now) === "before-window")
    .map((l) => l.repayFrom)
    .sort((a, b) => a - b)[0];
  return next ?? null;
}

/** Where "today" sits on a loan's timeline, 0..1. */
export function timelinePos(
  loan: Pick<LoanView, "openedAt" | "repayFrom" | "defaultFrom">,
  now: number,
): { start: number; today: number; window: number } {
  const start =
    loan.openedAt ?? loan.repayFrom - (loan.defaultFrom - loan.repayFrom);
  const span = Math.max(1, loan.defaultFrom - start);
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return {
    start,
    today: clamp((now - start) / span),
    window: clamp((loan.repayFrom - start) / span),
  };
}
