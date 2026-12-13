// A position's state as the screens show it (spec/v1.md 4.1 and 7;
// INTERFACES.md 3.1 and 5). The phase is recomputed from the clock, so a
// countdown that reaches the repay window enables Repay without a refetch.
// Everything here is pure: screens render what these functions answer.
import type { ActionId, EventView, Phase, PositionView } from "./api/schemas";
import { formatSpan, formatWhen } from "./format";

/** INTERFACES.md 3.2: a built transaction leaves at least this long to submit. */
export const SUBMIT_MARGIN_MS = 60_000;

export type Side = "lender" | "borrower";

/** Who is looking: the token(s) the wallet holds for this position. */
export interface Viewer {
  lender: boolean;
  /** holds the borrower token of the live cycle */
  borrower: boolean;
  /** holds a borrower token of an earlier cycle (repaid or orphaned by a default) */
  oldBorrower: boolean;
}

export const NOBODY: Viewer = {
  lender: false,
  borrower: false,
  oldBorrower: false,
};

/** INTERFACES.md 3.1 `phaseOf`, on the view's fields. */
export function phaseAt(
  v: Pick<
    PositionView,
    "state" | "expiresAt" | "due" | "repayFrom" | "claimFrom"
  >,
  now: number,
): Phase {
  switch (v.state) {
    case "offer":
      return v.expiresAt !== null && now >= v.expiresAt ? "expired" : "waiting";
    case "ended":
      return "ended";
    case "closed":
      return "closed";
    case "active": {
      if (v.due === null || v.repayFrom === null || v.claimFrom === null)
        return "running";
      if (now < v.repayFrom) return "before-window";
      if (now < v.due) return "repay-window";
      if (now < v.claimFrom) return "grace";
      return "claimable";
    }
  }
}

/** One button: enabled, or disabled with the reason shown next to it (INTERFACES.md 5). */
export interface ActionState {
  id: ActionId;
  enabled: boolean;
  reason: string | null;
}

const on = (id: ActionId): ActionState => ({ id, enabled: true, reason: null });
const off = (id: ActionId, reason: string): ActionState => ({
  id,
  enabled: false,
  reason,
});

export interface Ctx {
  now: number;
  dayMs: number;
  /** the wallet's address, to refuse taking one's own offer */
  address?: string | null;
  /** Settings `paused`: new loans (Take) are refused; nothing else is (spec 4.4, F5). */
  paused?: boolean;
}

/** Withdraw rewards: the lender side, or anyone with a custom `rewardsTo` (spec 4.2). */
function withdrawState(v: PositionView): ActionState {
  if (!v.stake.registered)
    return off("withdraw", "The stake account is closed.");
  if (v.stake.withdrawableLovelace === 0n)
    return off(
      "withdraw",
      v.state === "offer"
        ? "No rewards: nothing is staked until a borrower locks ADA."
        : "No rewards to withdraw yet.",
    );
  return on("withdraw");
}

/** The lender side's buttons in each phase (spec 7, Position; STATE_MACHINES.md 1.3). */
export function lenderActions(
  v: PositionView,
  phase: Phase,
  ctx: Ctx,
): ActionState[] {
  if (phase === "closed") return [];
  const when = (t: number) => formatWhen(t, ctx.dayMs);
  const list: ActionState[] = [];
  if (v.terms.rewardsTo === null) list.push(withdrawState(v));
  switch (phase) {
    case "waiting":
    case "expired":
    case "ended":
      list.push(on("close"));
      break;
    case "running":
      list.push(on("giveNotice"));
      break;
    case "before-window":
    case "repay-window":
    case "grace":
      list.push(
        off(
          "claim",
          v.claimFrom === null
            ? "Not claimable."
            : `You can claim on ${when(v.claimFrom)} if it is not repaid.`,
        ),
      );
      break;
    case "claimable":
      list.push(on("claim"));
      break;
  }
  if (phase === "running" || phase === "before-window") {
    // Renewable with notice given: it cannot be given twice (NP-09).
    if (v.terms.end.kind === "renewable" && phase === "before-window")
      list.push(off("giveNotice", "Notice was already given."));
  }
  // SM-P04 (SEC-01): a dated loan's payouts freeze once its repay window opens.
  const frozen =
    v.state === "active" &&
    v.repayFrom !== null &&
    ctx.now >= v.repayFrom - SUBMIT_MARGIN_MS;
  // No pool picker in the app (owner decision, 12 Dec): offers use the protocol's default pool.
  list.push(
    frozen
      ? off(
          "setPayouts",
          "Payouts cannot change once the repay window is open.",
        )
      : on("setPayouts"),
    on("transfer"),
  );
  return list;
}

/** The borrower side's buttons; only the live cycle's token acts (spec 2, Borrower token). */
export function borrowerActions(
  v: PositionView,
  phase: Phase,
  ctx: Ctx,
): ActionState[] {
  if (v.state !== "active") return [];
  const when = (t: number) => formatWhen(t, ctx.dayMs);
  const list: ActionState[] = [];
  switch (phase) {
    case "running":
      list.push(
        off(
          "repay",
          "A renewable loan has no due date until someone gives notice.",
        ),
        on("giveNotice"),
      );
      break;
    case "before-window":
      list.push(
        off(
          "repay",
          `Repayment opens on ${when(v.repayFrom ?? 0)}. There is no early repayment.`,
        ),
      );
      if (v.terms.end.kind === "renewable")
        list.push(off("giveNotice", "Notice was already given."));
      break;
    case "repay-window":
    case "grace":
      list.push(
        v.claimFrom !== null && ctx.now >= v.claimFrom - SUBMIT_MARGIN_MS
          ? off(
              "repay",
              "Too late to send a repayment safely. The lender may claim soon.",
            )
          : on("repay"),
      );
      break;
    case "claimable":
      list.push(off("repay", "Repayment closed; the lender may claim."));
      break;
    case "waiting":
    case "expired":
    case "ended":
    case "closed":
      break;
  }
  // The vote is the borrower side's on chain, but the app does not show it (owner decision, 12 Dec).
  list.push(on("transfer"));
  return list;
}

/** What anyone may do: take a waiting offer; claim or withdraw for custom payouts (spec 4.1, 4.2). */
export function anyoneActions(
  v: PositionView,
  phase: Phase,
  ctx: Ctx,
): ActionState[] {
  const list: ActionState[] = [];
  if (phase === "waiting") {
    const own =
      typeof ctx.address === "string" && v.holders.lender === ctx.address;
    list.push(
      ctx.paused === true
        ? off("take", "New loans are paused. Existing loans are not affected.")
        : own
          ? off("take", "This is your own offer.")
          : v.expiresAt !== null && ctx.now >= v.expiresAt - SUBMIT_MARGIN_MS
            ? off("take", "This offer is about to expire.")
            : on("take"),
    );
  }
  if (phase === "claimable" && v.terms.proceedsTo !== null)
    list.push(on("claim"));
  if (v.terms.rewardsTo !== null && phase !== "closed")
    list.push(withdrawState(v));
  return list;
}

export interface PositionActions {
  lender: ActionState[];
  borrower: ActionState[];
  anyone: ActionState[];
}

/** Every button for this viewer, from the clock's phase (INTERFACES.md 3.2 `availableActions`). */
export function actionsFor(
  v: PositionView,
  viewer: Viewer,
  ctx: Ctx,
): PositionActions {
  const phase = phaseAt(v, ctx.now);
  const lender = viewer.lender ? lenderActions(v, phase, ctx) : [];
  // A button the lender side already shows is not repeated under "Anyone can";
  // with a custom rewards_to the lender has no own Withdraw, so it stays there.
  const anyone = anyoneActions(v, phase, ctx).filter(
    (a) => !lender.some((l) => l.id === a.id),
  );
  return {
    lender,
    borrower: viewer.borrower ? borrowerActions(v, phase, ctx) : [],
    anyone,
  };
}

/** Enabled action ids, for checks and tests. */
export const enabledIds = (list: ActionState[]): ActionId[] =>
  list.filter((a) => a.enabled).map((a) => a.id);

// ---------------------------------------------------------------------------
// Renewable loans (spec 4.1 Due date; UC6)

/** The first period end strictly after `now`: "Renews on …". */
export function nextPeriodEnd(
  openedAt: number,
  termMs: number,
  now: number,
): number {
  const k = Math.max(1, Math.floor((now - openedAt) / termMs) + 1);
  return openedAt + k * termMs;
}

/** SM-N03: GiveNotice sets due to the first opened_at + k × term (k ≥ 1) at or after upper + notice. */
export function noticeDue(
  openedAt: number,
  termMs: number,
  noticeMs: number,
  upper: number,
): number {
  const target = upper + noticeMs;
  const k = Math.max(1, Math.ceil((target - openedAt) / termMs));
  return openedAt + k * termMs;
}

// ---------------------------------------------------------------------------
// What a card says (spec 7: every state has a screen state, never blank). Owner decision
// (12 Dec): one short headline, then facts as label / value rows; explanations in a tip.

export type Tone = "ok" | "warn" | "danger" | "neutral" | "reward" | "accent";

/** One fact on a card: a 1-3 word label, a value with its unit, an optional tip. */
export interface StatusRow {
  label: string;
  value: string;
  tip?: string;
}

export interface Status {
  /** the short pill: "Waiting for a borrower" */
  pill: string;
  tone: Tone;
  /** the card's one short line: "Repay 620 tUSDC" */
  headline: string;
  /** the explanation behind the headline, for an info tip */
  tip: string | null;
  /** the facts, at most three */
  rows: StatusRow[];
  /** the next date that matters, for the countdown */
  next: { label: string; at: number } | null;
  /** needs this holder to act now */
  urgent: boolean;
}

interface StatusCtx {
  now: number;
  dayMs: number;
  ticker: string;
  decimals: number;
  /** formats base units of the principal */
  tok: (n: bigint) => string;
  ada: (n: bigint) => string;
}

/** The status of a position for one side (or a passer-by: side null). */
export function statusOf(
  v: PositionView,
  side: Side | null,
  current: boolean,
  c: StatusCtx,
): Status {
  const when = (t: number) => formatWhen(t, c.dayMs);
  const span = (a: number, b: number) => formatSpan(a, b, c.dayMs);
  const phase = phaseAt(v, c.now);
  const principal = c.tok(v.terms.principalAmount);
  const collateral =
    v.collateralLovelace === null ? "the ADA" : c.ada(v.collateralLovelace);
  const locked: StatusRow[] =
    v.collateralLovelace === null
      ? []
      : [{ label: "Locked", value: c.ada(v.collateralLovelace) }];
  // An old borrower token: its loan was repaid (burned, so never listed) or defaulted.
  if (side === "borrower" && !current) {
    return {
      pill: "Defaulted",
      tone: "danger",
      headline: "The lender took the ADA",
      tip: `Not repaid in time. You kept the ${c.ticker}; this token no longer does anything.`,
      rows: [],
      next: null,
      urgent: false,
    };
  }
  switch (phase) {
    case "waiting": {
      const reposted = v.cycle > 0;
      return {
        pill: reposted ? "Repaid and reposted" : "Waiting for a borrower",
        tone: "neutral",
        headline: reposted
          ? "Reposted for the next borrower"
          : side === "lender"
            ? "Offer live"
            : "Open offer",
        tip: null,
        rows: [
          {
            label: "Open until",
            value: v.expiresAt === null ? "You close it" : when(v.expiresAt),
          },
        ],
        next:
          v.expiresAt === null ? null : { label: "Expires", at: v.expiresAt },
        urgent: false,
      };
    }
    case "expired":
      return {
        pill: "Expired",
        tone: "warn",
        headline:
          side === "lender"
            ? `Close to take back ${principal}`
            : "Offer expired",
        tip: "Nobody can borrow from it any more.",
        rows: [],
        next: null,
        urgent: side === "lender",
      };
    case "running": {
      const opened = v.openedAt ?? c.now;
      const next = nextPeriodEnd(opened, v.terms.termMs, c.now);
      const noticeBy = v.clock ? next - v.clock.noticeMs : next;
      const dueIfNow = v.clock
        ? noticeDue(opened, v.terms.termMs, v.clock.noticeMs, c.now)
        : next;
      // Spec 4.1 (Renewable): "Renews on [next period end]; give notice by [period end - notice]".
      // Once this period's notice date has passed, the date shown is the one for the period
      // end that notice can still reach.
      const reachableBy =
        noticeBy > c.now ? noticeBy : dueIfNow - (next - noticeBy);
      return {
        pill: "Renewing",
        tone: "ok",
        headline: "No repayment until notice",
        tip: "It renews each term with no transaction until either side gives notice.",
        rows: [
          { label: "Renews on", value: when(next) },
          {
            label: "Notice by",
            value: when(reachableBy),
            tip:
              noticeBy > c.now
                ? `Notice by then ends it on ${when(next)}.`
                : `Notice given now makes it due on ${when(dueIfNow)}.`,
          },
        ],
        next: { label: "Renews", at: next },
        urgent: false,
      };
    }
    case "before-window": {
      const from = v.repayFrom ?? 0;
      const soon =
        v.clock !== null && c.now >= from - 2 * v.clock.repayWindowMs;
      return {
        pill: soon ? "Due soon" : side === "borrower" ? "Borrowed" : "Lent",
        tone: soon ? "warn" : "ok",
        headline:
          side === "borrower"
            ? `Repay ${principal}`
            : side === "lender"
              ? `Lent ${principal}`
              : `Loan of ${principal}`,
        tip: null,
        rows: [
          {
            label: "Repay window",
            value: span(from, v.claimFrom ?? 0),
            tip: `Due ${when(v.due ?? 0)}; the window includes the grace period. No early repayment.`,
          },
          ...locked,
        ],
        next: { label: "Repayment opens", at: from },
        urgent: false,
      };
    }
    case "repay-window":
      return {
        pill: "Repayment window open",
        tone: "accent",
        headline:
          side === "borrower"
            ? `Repay ${principal}`
            : "Waiting for the borrower",
        tip: null,
        rows: [
          { label: "Due", value: when(v.due ?? 0) },
          {
            label: "Claim from",
            value: when(v.claimFrom ?? 0),
            tip: "After the grace period the lender may claim the ADA.",
          },
          ...(side === "borrower"
            ? [{ label: "You get back", value: collateral }]
            : locked),
        ],
        next: { label: "Due", at: v.due ?? 0 },
        urgent: side === "borrower",
      };
    case "grace":
      return {
        pill: "Past due",
        tone: "warn",
        headline: side === "borrower" ? `Repay ${principal} now` : "Past due",
        tip:
          side === "borrower"
            ? "Still repayable during the grace period. Miss it and the ADA goes to the lender."
            : "Still repayable by the borrower during the grace period.",
        rows: [
          side === "borrower"
            ? { label: "Repay before", value: when(v.claimFrom ?? 0) }
            : { label: "Claim from", value: when(v.claimFrom ?? 0) },
          ...locked,
        ],
        next: { label: "Grace ends", at: v.claimFrom ?? 0 },
        urgent: side === "borrower",
      };
    case "claimable":
      return {
        pill: "Not repaid",
        tone: "danger",
        headline:
          side === "borrower"
            ? "The lender may claim"
            : side === "lender"
              ? `Claim ${collateral}`
              : "Not repaid",
        tip:
          side === "borrower"
            ? `You keep the ${c.ticker}; the ${collateral} go to the lender.`
            : v.terms.proceedsTo !== null
              ? "Anyone can send the claim: the ADA goes to the payout address."
              : null,
        rows: [{ label: "Not repaid by", value: when(v.claimFrom ?? 0) }],
        next: null,
        urgent: side === "lender",
      };
    case "ended":
      return endedStatus(v, side, c, principal);
    case "closed":
      return {
        pill: "Closed",
        tone: "neutral",
        headline:
          v.outcome === "cancelled"
            ? "Offer cancelled"
            : v.outcome === "defaulted"
              ? "Closed after a default"
              : v.outcome === "repaid"
                ? "Closed after repayment"
                : "Closed",
        tip: "Everything left was paid out and the tokens were burned.",
        rows: [],
        next: null,
        urgent: false,
      };
  }
}

const CLOSE_TIP =
  "Close also withdraws the last rewards and returns the stake deposit.";

function endedStatus(
  v: PositionView,
  side: Side | null,
  c: StatusCtx,
  principal: string,
): Status {
  const defaulted = v.outcome === "defaulted";
  const base = {
    pill: defaulted ? "Defaulted" : "Repaid",
    tone: (defaulted ? "danger" : "ok") as Tone,
    next: null,
  };
  switch (v.holds) {
    case "proceeds":
      return {
        ...base,
        headline: side === "lender" ? "Close to collect" : "Repaid",
        tip: side === "lender" ? CLOSE_TIP : null,
        rows: [
          {
            label: side === "lender" ? "Waiting for you" : "Waits for lender",
            value: principal,
          },
        ],
        urgent: side === "lender",
      };
    case "collateral": {
      const ada = c.ada(v.value.lovelace - v.reserveLovelace);
      return {
        ...base,
        headline: side === "lender" ? "Close to collect" : "Defaulted",
        tip: side === "lender" ? CLOSE_TIP : null,
        rows: [
          {
            label: side === "lender" ? "Waiting for you" : "Waits for lender",
            value: ada,
          },
        ],
        urgent: side === "lender",
      };
    }
    case "nothing":
    case null:
      return {
        ...base,
        headline: "Paid out",
        tip:
          side === "lender"
            ? "Close to take back the reserve, the last rewards and the stake deposit."
            : "Only the reserve is left at the position.",
        rows: [
          {
            label: "Sent to payout",
            value: defaulted ? "The ADA" : principal,
          },
        ],
        urgent: false,
      };
  }
}

// ---------------------------------------------------------------------------
// Notices (spec 7; INTERFACES.md 5)

export type NoticeKind =
  | "window-open"
  | "due-soon"
  | "repaid"
  | "reposted"
  | "defaulted"
  | "still-waiting"
  | "notice-given";

export interface Notice {
  kind: NoticeKind;
  text: string;
}

/**
 * INTERFACES.md 5: repay-window → "Repayment window open"; before-window within
 * 2 × repay window → "Due soon"; repaid / reposted; defaulted; waiting older
 * than a day → "Offer still waiting"; notice given.
 */
export function noticesOf(
  v: PositionView,
  now: number,
  dayMs: number,
  events: EventView[] | null = null,
): Notice[] {
  const phase = phaseAt(v, now);
  const out: Notice[] = [];
  if (phase === "repay-window")
    out.push({ kind: "window-open", text: "Repayment window open" });
  if (
    phase === "before-window" &&
    v.clock !== null &&
    v.repayFrom !== null &&
    now >= v.repayFrom - 2 * v.clock.repayWindowMs
  )
    out.push({ kind: "due-soon", text: "Due soon" });
  const last = events?.at(-1)?.type;
  if (last === "reposted" || (phase === "waiting" && v.cycle > 0))
    out.push({ kind: "reposted", text: "Repaid and reposted" });
  else if (last === "repaid" || (phase === "ended" && v.outcome === "repaid"))
    out.push({ kind: "repaid", text: "Repaid" });
  if (v.outcome === "defaulted")
    out.push({ kind: "defaulted", text: "Defaulted" });
  if (phase === "waiting") {
    // The time it has been waiting: the creation (or repost) event, else the last change.
    const since =
      events
        ?.filter((e) => e.type === "created" || e.type === "reposted")
        .at(-1)?.time ?? v.updatedAt;
    if (now - since > dayMs)
      out.push({ kind: "still-waiting", text: "Offer still waiting" });
  }
  if (
    v.state === "active" &&
    v.terms.end.kind === "renewable" &&
    v.due !== null
  )
    out.push({ kind: "notice-given", text: "Notice given" });
  return out;
}

// ---------------------------------------------------------------------------
// Timeline (spec 4.1 diagram: opened → window → due → grace → claimable)

export interface Timeline {
  start: number;
  end: number;
  /** 0..1 positions on the bar */
  today: number;
  window: number;
  due: number;
}

/** Where today, the window and the due date sit between opening and the end of grace. */
export function timelineOf(v: PositionView, now: number): Timeline | null {
  const { openedAt, repayFrom, due, claimFrom } = v;
  if (
    openedAt === null ||
    repayFrom === null ||
    due === null ||
    claimFrom === null
  )
    return null;
  const span = Math.max(1, claimFrom - openedAt);
  const at = (t: number) => Math.min(1, Math.max(0, (t - openedAt) / span));
  return {
    start: openedAt,
    end: claimFrom,
    today: at(now),
    window: at(repayFrom),
    due: at(due),
  };
}

// ---------------------------------------------------------------------------
// Buttons

/** A button's words for each action. */
export const ACTION_LABEL: Record<ActionId, string> = {
  take: "Borrow",
  repay: "Repay",
  claim: "Claim the ADA",
  giveNotice: "Give notice",
  setPayouts: "Change payouts",
  close: "Close",
  withdraw: "Withdraw rewards",
  // Not offered in the app (owner decision, 12 Dec); kept for the API's action ids.
  changePool: "Change pool",
  changeVote: "Change vote",
  transfer: "Transfer",
};

/** Actions that need a small form first (an address). */
export const NEEDS_FORM: ReadonlySet<ActionId> = new Set<ActionId>([
  "setPayouts",
  "transfer",
]);

/** The one action a card puts first when the holder must act now. */
export function primaryAction(list: ActionState[]): ActionId | null {
  const order: ActionId[] = ["repay", "claim", "close", "giveNotice", "take"];
  return order.find((id) => list.some((a) => a.id === id && a.enabled)) ?? null;
}

/** Who the wallet is for a position, from its portfolio items for that position. */
export function viewerOf(items: { side: Side; current: boolean }[]): Viewer {
  return {
    lender: items.some((i) => i.side === "lender"),
    borrower: items.some((i) => i.side === "borrower" && i.current),
    oldBorrower: items.some((i) => i.side === "borrower" && !i.current),
  };
}

// ---------------------------------------------------------------------------
// The redesign (docs/v1/design/README.md, frames Portfolio and Position): a status chip,
// the short reference, the four-step timeline.

/** The chip tones of components/Chip.tsx: active, repay (needs you), claim, offer, ended. */
export type ChipTone = "active" | "repay" | "claim" | "offer" | "ended";

export interface ChipView {
  word: string;
  tone: ChipTone;
}

/**
 * The status chip of a token: a few words ("Repay open", "Claimable", "Waiting for a borrower").
 * An offer's words are the pill's (Lend, Your offers), so every screen says one status one way
 * (UC1, UC5). The tone is "repay" only when this holder must act; a lender's collect or claim
 * is "claim".
 */
export function chipOf(
  v: PositionView,
  side: Side | null,
  current: boolean,
  now: number,
  dayMs: number,
  events: EventView[] | null = null,
): ChipView {
  if (side === "borrower" && !current)
    return { word: "Defaulted", tone: "ended" };
  const phase = phaseAt(v, now);
  const kinds = new Set(noticesOf(v, now, dayMs, events).map((n) => n.kind));
  const mine = (tone: ChipTone, who: Side): ChipTone =>
    side === who ? tone : "active";
  switch (phase) {
    case "waiting":
      return {
        word: kinds.has("reposted")
          ? "Repaid and reposted"
          : kinds.has("still-waiting")
            ? "Still waiting"
            : "Waiting for a borrower",
        tone: "offer",
      };
    case "expired":
      return { word: "Expired", tone: side === "lender" ? "repay" : "ended" };
    case "running":
      return { word: "Renewing", tone: "active" };
    case "before-window":
      return kinds.has("due-soon")
        ? { word: "Due soon", tone: mine("repay", "borrower") }
        : kinds.has("notice-given")
          ? { word: "Notice given", tone: "active" }
          : { word: "Active", tone: "active" };
    case "repay-window":
      return { word: "Repay open", tone: mine("repay", "borrower") };
    case "grace":
      return { word: "Past due", tone: mine("repay", "borrower") };
    case "claimable":
      return side === "lender" || (side === null && v.terms.proceedsTo !== null)
        ? { word: "Claimable", tone: "claim" }
        : { word: "Not repaid", tone: "ended" };
    case "ended":
      return {
        word: v.outcome === "defaulted" ? "Defaulted" : "Repaid",
        tone:
          side === "lender" &&
          (v.holds === "proceeds" || v.holds === "collateral")
            ? "claim"
            : "ended",
      };
    case "closed":
      return { word: "Closed", tone: "ended" };
  }
}

/** "Loan #A7F3" / "Offer #D9A0": the first four hex digits of the position id. */
export function refOf(v: Pick<PositionView, "id" | "state">): string {
  return `${v.state === "offer" ? "Offer" : "Loan"} #${v.id.slice(0, 4).toUpperCase()}`;
}

export interface Step {
  label: string;
  /** a date, or a span for the repay window */
  when: string;
  done: boolean;
}

export interface Steps {
  steps: Step[];
  /** 0..1 along the bar: where today sits (the four steps are evenly spaced) */
  today: number;
}

/**
 * The four steps of a dated loan (frame Position): offer posted, taken, the repay window, the
 * claim. Today sits between the steps it falls between, so the bar reads like the steps.
 */
export function stepsOf(
  v: PositionView,
  events: EventView[],
  side: Side | null,
  now: number,
  dayMs: number,
): Steps | null {
  const { openedAt, repayFrom, due, claimFrom } = v;
  if (
    openedAt === null ||
    repayFrom === null ||
    due === null ||
    claimFrom === null
  )
    return null;
  const posted =
    events
      .filter((e) => e.type === "created" || e.type === "reposted")
      .filter((e) => e.time <= openedAt)
      .at(-1)?.time ?? null;
  const when = (t: number) => formatWhen(t, dayMs);
  const knots = [posted ?? openedAt, openedAt, repayFrom, claimFrom];
  let today = 0.75;
  for (let i = 0; i < 3; i++) {
    const a = knots[i] ?? 0;
    const b = knots[i + 1] ?? 0;
    if (now < b) {
      today = (i + (b > a ? Math.max(0, now - a) / (b - a) : 1)) / 4;
      break;
    }
  }
  return {
    today: Math.min(1, Math.max(0, today)),
    steps: [
      {
        label: "Offer posted",
        when: posted === null ? "—" : when(posted),
        done: true,
      },
      { label: "Taken", when: when(openedAt), done: now >= openedAt },
      {
        label: "Repay window",
        // Grace included, as in the borrow sheet: repayable until the lender may claim.
        when: formatSpan(repayFrom, claimFrom, dayMs),
        done: now >= repayFrom,
      },
      {
        label:
          side === "lender"
            ? "Claim if unpaid"
            : side === "borrower"
              ? "Lender may claim"
              : "Claimable",
        when: `from ${when(claimFrom)}`,
        done: now >= claimFrom,
      },
    ],
  };
}
