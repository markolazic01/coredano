// The seeding state machine: from what the backend says about a scenario's position, the
// next action, a wait, done, or stuck. Pure, so a rerun after any interruption is provably
// safe (tests: story.test.ts, ids DM-STY-*):
//   DM-STY-01 a step counts as done from the position alone; a done step is never repeated
//   DM-STY-02 a step is taken only when spec 4.1 allows it now; otherwise wait or stuck
//   DM-STY-03 one round acts at most once per wallet (no two transactions race on its UTxOs)
//   DM-STY-04 interrupted runs converge: every scenario reaches its `expect`, then no-op
import type { PositionView } from "./api.js";
import type { Scenario, StepKind } from "./scenarios.js";

/** Slack after a window opens before acting, for clock skew between here and the chain. */
export const WAIT_MARGIN_MS = 5_000;
/** The SDK refuses a Repay that could not be submitted before grace ends (INTERFACES.md 3.2). */
export const SUBMIT_MARGIN_MS = 60_000;

export type Next =
  | { kind: "act"; step: StepKind; actor: string }
  | { kind: "wait"; until: number; why: string }
  | { kind: "done" }
  | { kind: "stuck"; why: string };

type Seen = Pick<
  PositionView,
  "state" | "phase" | "cycle" | "outcome" | "holds" | "due" | "repayFrom" | "claimFrom" | "holders"
>;

/** Has the position already gone through `step`? (DM-STY-01) */
export function stepDone(
  step: StepKind,
  s: Scenario,
  v: Seen | null,
  addressOf: (label: string) => string,
): boolean {
  if (v === null) return false;
  const pastFirstLoan =
    v.state === "ended" || v.cycle > 0 || (v.state === "closed" && v.outcome !== "cancelled");
  switch (step) {
    case "create":
      return true;
    case "take":
      return v.state === "active" || pastFirstLoan;
    case "notice":
      return (v.state === "active" && v.due !== null) || pastFirstLoan;
    case "repay":
      return v.outcome === "repaid" || (v.state === "offer" && v.cycle > 0);
    case "claim":
      return v.outcome === "defaulted";
    case "close":
      return v.state === "closed";
    case "transfer-lender":
      return s.buyer !== null && v.holders.lender === addressOf(s.buyer);
  }
}

/** Whether the view has left the scenario's path (it can no longer reach `expect`). */
function offPath(s: Scenario, v: Seen): string | null {
  if (v.outcome === "defaulted" && !s.path.includes("claim")) return "the loan defaulted instead";
  if (v.outcome === "repaid" && !s.path.includes("repay")) return "the loan was repaid instead";
  if (v.state === "closed" && !s.path.includes("close")) return "the position was closed";
  return null;
}

/** The next thing to do for one scenario (DM-STY-01, DM-STY-02). */
export function nextStep(
  s: Scenario,
  v: Seen | null,
  now: number,
  addressOf: (label: string) => string,
): Next {
  if (v !== null) {
    const off = offPath(s, v);
    if (off !== null) return { kind: "stuck", why: off };
  }
  const step = s.path.find((k) => !stepDone(k, s, v, addressOf));
  if (step === undefined) return { kind: "done" };
  if (step === "create") return { kind: "act", step, actor: s.lender };
  if (v === null) return { kind: "stuck", why: "no position" };
  const lenderSide = v.holders.lender ?? addressOf(s.lender);
  const lenderLabel = s.buyer !== null && lenderSide === addressOf(s.buyer) ? s.buyer : s.lender;
  const borrower = s.borrower ?? "";

  switch (step) {
    case "take":
      if (v.state !== "offer") return { kind: "stuck", why: `cannot take from ${v.state}` };
      if (v.phase !== "waiting") return { kind: "stuck", why: "the offer expired" };
      return { kind: "act", step, actor: borrower };
    case "notice":
      if (v.state !== "active") return { kind: "stuck", why: `cannot give notice from ${v.state}` };
      return { kind: "act", step, actor: s.noticeBy === "lender" ? lenderLabel : borrower };
    case "repay":
      if (v.state !== "active") return { kind: "stuck", why: `cannot repay from ${v.state}` };
      if (v.due === null || v.repayFrom === null)
        return { kind: "stuck", why: "no due date (renewable without notice)" };
      if (
        v.phase === "claimable" ||
        (v.claimFrom !== null && now >= v.claimFrom - SUBMIT_MARGIN_MS)
      ) {
        return { kind: "stuck", why: "the repay window was missed" };
      }
      if (v.phase === "repay-window" || v.phase === "grace") {
        return now >= v.repayFrom + WAIT_MARGIN_MS
          ? { kind: "act", step, actor: borrower }
          : { kind: "wait", until: v.repayFrom + WAIT_MARGIN_MS, why: "repay window margin" };
      }
      return { kind: "wait", until: v.repayFrom + WAIT_MARGIN_MS, why: "repay window opens" };
    case "claim":
      if (v.state !== "active") return { kind: "stuck", why: `cannot claim from ${v.state}` };
      if (v.claimFrom === null)
        return { kind: "stuck", why: "no due date (renewable without notice)" };
      if (v.phase === "claimable" && now >= v.claimFrom + WAIT_MARGIN_MS) {
        return { kind: "act", step, actor: lenderLabel };
      }
      return { kind: "wait", until: v.claimFrom + WAIT_MARGIN_MS, why: "grace ends" };
    case "close":
      if (v.state === "active") return { kind: "stuck", why: "an active loan cannot be closed" };
      return { kind: "act", step, actor: lenderLabel };
    case "transfer-lender":
      return { kind: "act", step, actor: s.lender };
  }
}

export interface Round {
  acts: { scenario: Scenario; step: StepKind; actor: string }[];
  /** The earliest wait among scenarios with nothing to do now; null if none waits. */
  waitUntil: number | null;
  stuck: { scenario: Scenario; why: string }[];
  done: Scenario[];
}

/** One round over all scenarios: at most one act per wallet, in catalogue order (DM-STY-03). */
export function planRound(
  scenarios: readonly Scenario[],
  views: ReadonlyMap<string, Seen | null>,
  now: number,
  addressOf: (label: string) => string,
): Round {
  const round: Round = { acts: [], waitUntil: null, stuck: [], done: [] };
  const busy = new Set<string>();
  for (const s of scenarios) {
    const next = nextStep(s, views.get(s.id) ?? null, now, addressOf);
    switch (next.kind) {
      case "act":
        if (!busy.has(next.actor)) {
          busy.add(next.actor);
          round.acts.push({ scenario: s, step: next.step, actor: next.actor });
        } else {
          round.waitUntil = Math.min(round.waitUntil ?? now, now);
        }
        break;
      case "wait":
        round.waitUntil = Math.min(round.waitUntil ?? next.until, next.until);
        break;
      case "stuck":
        round.stuck.push({ scenario: s, why: next.why });
        break;
      case "done":
        round.done.push(s);
        break;
    }
  }
  return round;
}

/**
 * Whether a found position can still serve the scenario: not off its path, and not moved past
 * its end state by someone else (a visitor took a seeded offer, closed it, ...). An unusable one
 * is left alone and a rerun creates a fresh position for the scenario.
 */
export function usable(
  s: Scenario,
  v: Seen,
  now: number,
  addressOf: (label: string) => string,
): boolean {
  if (offPath(s, v) !== null) return false;
  const complete = s.path.every((k) => stepDone(k, s, v, addressOf));
  if (!complete) return nextStep(s, v, now, addressOf).kind !== "stuck";
  return v.state === s.expect.state && (s.expect.cycle === undefined || v.cycle === s.expect.cycle);
}

/** Whether a view matches the scenario's `expect` (what DEMO.md promises is on screen). */
export function meetsExpectation(s: Scenario, v: Seen | null): boolean {
  if (v === null) return false;
  const e = s.expect;
  return (
    v.state === e.state &&
    e.phases.includes(v.phase) &&
    (e.holds === undefined || v.holds === e.holds) &&
    (e.outcome === undefined || v.outcome === e.outcome) &&
    (e.cycle === undefined || v.cycle === e.cycle)
  );
}

/**
 * Finds the scenario's position among all positions: same lender side (or its buyer), same
 * amount, term, ratio and end option, still usable (see `usable`). Several matches (an earlier
 * interrupted run created two) resolve to the most advanced one; the others are never acted on.
 */
export function findPosition<V extends Seen & Pick<PositionView, "terms" | "id">>(
  s: Scenario,
  all: readonly V[],
  now: number,
  addressOf: (label: string) => string,
  decimals = 6,
): V | null {
  const amount = (BigInt(s.amountUsdc) * 10n ** BigInt(decimals)).toString();
  const owners = new Set([addressOf(s.lender), ...(s.buyer === null ? [] : [addressOf(s.buyer)])]);
  const mine = all.filter(
    (v) =>
      v.terms.principalAmount === amount &&
      v.terms.termMs === s.termMs &&
      v.terms.ratioBps === s.ratioBps &&
      v.terms.end.kind === s.end &&
      (v.state === "closed" || (v.holders.lender !== null && owners.has(v.holders.lender))) &&
      usable(s, v, now, addressOf),
  );
  const progress = (v: V) => s.path.filter((k) => stepDone(k, s, v, addressOf)).length;
  return mine.reduce<V | null>(
    (best, v) => (best === null || progress(v) > progress(best) ? v : best),
    null,
  );
}
