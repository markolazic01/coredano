// Portfolio (spec/v1.md 7; frame Portfolio): one card per token held; phases come from the clock (LOAN-1).
import type { ActionId, Phase, PortfolioItem } from "./api/schemas";
import type { Tracked } from "./tx/machine";
import { formatAda, formatToken, formatWhen, formatWhole } from "./format";
import { ratioText } from "./loan";
import {
  actionsFor,
  chipOf,
  phaseAt,
  primaryAction,
  refOf,
  statusOf,
  type ChipView,
  type Side,
  type Status,
} from "./position";
import { termChip } from "./terms";

export interface Card {
  item: PortfolioItem;
  phase: Phase;
  status: Status;
}

export interface PortfolioCtx {
  now: number;
  dayMs: number;
  ticker: string;
  decimals: number;
}

export function cardOf(item: PortfolioItem, c: PortfolioCtx): Card {
  const v = item.position;
  return {
    item,
    phase: phaseAt(v, c.now),
    status: statusOf(v, item.side, item.current, {
      ...c,
      tok: (n) => formatToken(n, c.decimals, c.ticker),
      ada: (n) => `${formatWhole(n, 6)} ADA`,
    }),
  };
}

export const cardsOf = (items: PortfolioItem[], c: PortfolioCtx): Card[] =>
  items.map((i) => cardOf(i, c));

export type Group = "active" | "offer" | "ended";

export function groupOf(card: Card): Group {
  if (card.item.side === "borrower" && !card.item.current) return "ended";
  if (card.phase === "ended" || card.phase === "closed") return "ended";
  if (card.phase === "waiting" || card.phase === "expired") return "offer";
  return "active";
}

const nextAt = (c: Card) => c.status.next?.at ?? Number.MAX_SAFE_INTEGER;
const RANK: Record<Group, number> = { active: 1, offer: 2, ended: 3 };

/** The button a Needs-you card links to: the position page's own first enabled action for this token. */
export function needAction(
  card: Card,
  c: Pick<PortfolioCtx, "now" | "dayMs">,
): ActionId | null {
  const { side, current, position } = card.item;
  const acts = actionsFor(
    position,
    {
      lender: side === "lender",
      borrower: side === "borrower" && current,
      oldBorrower: side === "borrower" && !current,
    },
    { now: c.now, dayMs: c.dayMs },
  );
  return primaryAction([...acts.lender, ...acts.borrower, ...acts.anyone]);
}

/** Needs you: what this holder must do now (repay open, claimable, collect), soonest first. */
export function needsYou(
  cards: Card[],
  c: Pick<PortfolioCtx, "now" | "dayMs">,
): Card[] {
  return cards
    .filter((card) => card.status.urgent && needAction(card, c) !== null)
    .sort((a, b) => nextAt(a) - nextAt(b));
}

export type Sort = "urgent" | "new" | "large";

export const SORTS: { value: Sort; label: string }[] = [
  { value: "urgent", label: "Most urgent" },
  { value: "new", label: "Newest" },
  { value: "large", label: "Largest" },
];

const urgency = (c: Card) => (c.status.urgent ? 0 : RANK[groupOf(c)]);
const startedAt = (c: Card) =>
  c.item.position.openedAt ?? c.item.position.updatedAt;
const amountOf = (c: Card) => c.item.position.terms.principalAmount;

/** Most urgent (needs you, then live, offers, ended; the next date first), newest, largest. */
export function sortCards(cards: Card[], sort: Sort): Card[] {
  const by: Record<Sort, (a: Card, b: Card) => number> = {
    urgent: (a, b) => urgency(a) - urgency(b) || nextAt(a) - nextAt(b),
    new: (a, b) => startedAt(b) - startedAt(a),
    large: (a, b) =>
      amountOf(a) === amountOf(b) ? 0 : amountOf(a) > amountOf(b) ? -1 : 1,
  };
  return [...cards].sort(
    (a, b) => by[sort](a, b) || a.item.unit.localeCompare(b.item.unit),
  );
}

export type Filter = "all" | Group;

export const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "offer", label: "Offers" },
  { value: "ended", label: "Ended" },
];

export const matches = (card: Card, f: Filter): boolean =>
  f === "all" || groupOf(card) === f;

export interface Row {
  label: string;
  value: string;
  tone?: "accent";
}

export interface Face {
  role: string;
  ref: string;
  chip: ChipView;
  big: string;
  unit: string;
  rows: Row[];
  flow: boolean;
}

const ACCRUING: ReadonlySet<Phase> = new Set<Phase>([
  "running",
  "before-window",
  "repay-window",
  "grace",
]);

export function faceOf(card: Card, c: PortfolioCtx): Face {
  const { item, phase } = card;
  const v = item.position;
  const side: Side = item.side;
  const t = c.ticker;
  const when = (ms: number | null) =>
    ms === null ? "—" : formatWhen(ms, c.dayMs);
  const whole = (n: bigint) => formatWhole(n, c.decimals);
  const tok = (n: bigint) => formatToken(n, c.decimals, t);
  const adaWhole = (n: bigint) => formatWhole(n, 6);
  const principal = v.terms.principalAmount;
  const rewards = (label: string): Row => ({
    label,
    value: formatAda(v.stake.earnedLovelace),
    tone: "accent",
  });
  const locked: Row = {
    label: "ADA locked",
    value:
      v.collateralLovelace === null
        ? "—"
        : `${adaWhole(v.collateralLovelace)} ADA`,
  };
  const terms: Row = {
    label: "Terms",
    value: `${ratioText(v.terms.ratioBps)} · ${termChip(v.terms.termMs, c.dayMs)}`,
  };
  const base = {
    role: side === "lender" ? "Lender side" : "Borrower side",
    ref: refOf(v),
    chip: chipOf(v, side, item.current, c.now, c.dayMs),
    flow: side === "lender" && ACCRUING.has(phase),
  };
  const face = (big: string, unit: string, rows: Row[]): Face => ({
    ...base,
    big,
    unit,
    rows,
  });
  if (side === "borrower") {
    if (!item.current)
      return face(whole(principal), `${t} kept`, [
        { label: "ADA", value: "Taken by the lender" },
      ]);
    switch (phase) {
      case "running":
        return face(whole(principal), `${t} borrowed`, [
          locked,
          {
            label: "Renews on",
            value: when(
              v.renewal?.nextPeriodEnd ?? card.status.next?.at ?? null,
            ),
          },
        ]);
      case "before-window":
        return face(whole(principal), `${t} to repay`, [
          locked,
          { label: "Repay from", value: when(v.repayFrom) },
        ]);
      case "repay-window":
        return face(whole(principal), `${t} to repay`, [
          locked,
          { label: "Due", value: when(v.due) },
        ]);
      case "grace":
        return face(whole(principal), `${t} to repay`, [
          locked,
          { label: "Repay before", value: when(v.claimFrom) },
        ]);
      case "claimable":
        return face(whole(principal), `${t} borrowed`, [
          locked,
          { label: "Not repaid by", value: when(v.claimFrom) },
        ]);
      case "waiting":
      case "expired":
      case "ended":
      case "closed":
        return face(
          whole(principal),
          `${t} ${v.outcome === "defaulted" ? "kept" : "repaid"}`,
          [],
        );
    }
  }
  switch (phase) {
    case "waiting":
      return face(whole(principal), `${t} on offer`, [
        terms,
        {
          label: "Open until",
          value: v.expiresAt === null ? "You close it" : when(v.expiresAt),
        },
      ]);
    case "expired":
      return face(whole(principal), `${t} to take back`, [
        terms,
        { label: "Expired", value: when(v.expiresAt) },
      ]);
    case "running":
      return face(whole(principal), `${t} lent`, [
        rewards("Rewards so far"),
        {
          label: "Renews on",
          value: when(v.renewal?.nextPeriodEnd ?? card.status.next?.at ?? null),
        },
      ]);
    case "before-window":
      return face(whole(principal), `${t} lent`, [
        rewards("Rewards so far"),
        { label: "Repay from", value: when(v.repayFrom) },
      ]);
    case "repay-window":
      return face(whole(principal), `${t} lent`, [
        rewards("Rewards so far"),
        { label: "Due", value: when(v.due) },
      ]);
    case "grace":
      return face(whole(principal), `${t} lent`, [
        rewards("Rewards so far"),
        { label: "Claim from", value: when(v.claimFrom) },
      ]);
    case "claimable":
      return v.collateralLovelace === null
        ? face(whole(principal), `${t} lent`, [
            { label: "Not repaid by", value: when(v.claimFrom) },
          ])
        : face(adaWhole(v.collateralLovelace), "ADA to claim", [
            { label: "Lent", value: tok(principal) },
            { label: "Not repaid by", value: when(v.claimFrom) },
          ]);
    case "ended":
    case "closed": {
      const earned = rewards("Rewards earned");
      if (v.holds === "proceeds")
        return face(whole(principal), `${t} to collect`, [
          earned,
          { label: "Repaid", value: when(v.updatedAt) },
        ]);
      if (v.holds === "collateral")
        return face(
          adaWhole(v.value.lovelace - v.reserveLovelace),
          "ADA to collect",
          [earned, { label: "Not repaid", value: when(v.updatedAt) }],
        );
      return face(
        whole(principal),
        `${t} ${v.outcome === "defaulted" ? "lent" : v.outcome === "cancelled" ? "offered" : "repaid"}`,
        [
          earned,
          {
            label: "Sent to payout",
            value: v.outcome === "defaulted" ? "The ADA" : tok(principal),
          },
        ],
      );
    }
  }
}

export function needLine(card: Card, c: PortfolioCtx): string {
  const n = card.status.next;
  if (n !== null) return `${n.label} ${formatWhen(n.at, c.dayMs)}`;
  const r = card.status.rows[0];
  return r === undefined ? refOf(card.item.position) : `${r.label} ${r.value}`;
}

export interface Totals {
  /** principal out in live loans, lender side */
  lent: bigint;
  /** principal owed on live loans, borrower side */
  borrowed: bigint;
  rewards: bigint;
  next: number | null;
}

export function totalsOf(items: PortfolioItem[], now: number): Totals {
  const seen = new Set<string>();
  let lent = 0n;
  let borrowed = 0n;
  for (const i of items) {
    if (i.position.state !== "active") continue;
    const key = `${i.side}:${i.positionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (i.side === "lender") lent += i.position.terms.principalAmount;
    else if (i.current) borrowed += i.position.terms.principalAmount;
  }
  return {
    lent,
    borrowed,
    rewards: lenderRewards(items),
    next: nextRepayment(items, now),
  };
}

export function nextRepayment(
  items: PortfolioItem[],
  now: number,
): number | null {
  const next = items
    .filter(
      (i) =>
        i.side === "borrower" &&
        i.current &&
        phaseAt(i.position, now) === "before-window" &&
        i.position.repayFrom !== null,
    )
    .map((i) => i.position.repayFrom ?? 0)
    .sort((a, b) => a - b)[0];
  return next ?? null;
}

/** Rewards so far, summed over the lender cards (each position counted once). */
export function lenderRewards(items: PortfolioItem[]): bigint {
  const seen = new Set<string>();
  let total = 0n;
  for (const i of items) {
    if (i.side !== "lender" || seen.has(i.positionId)) continue;
    seen.add(i.positionId);
    total += i.position.stake.earnedLovelace;
  }
  return total;
}

/**
 * TX-7: the holdings `address` shows, less each token it sent in a transfer the wallet accepted
 * and that has not failed. The backend lists a transferred token until its holder sync sees the
 * move; a dropped transfer brings the token back. Only the sending address's view changes, so a
 * receiver in the same tab sees what it got.
 */
export function withoutSent(
  items: PortfolioItem[],
  tracked: Tracked[],
  address: string,
): PortfolioItem[] {
  const sent = new Set(
    tracked.flatMap((t) =>
      t.kind === "transfer" &&
      t.unit !== undefined &&
      t.from === address &&
      (t.status === "confirming" || t.status === "slow")
        ? [t.unit]
        : [],
    ),
  );
  return sent.size === 0 ? items : items.filter((i) => !sent.has(i.unit));
}
