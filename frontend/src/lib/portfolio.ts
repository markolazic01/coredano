// Portfolio (spec/v1.md 7): one card per token held, both sides, grouped by
// what the holder should do. Phases come from the clock (LOAN-1).
import type { Phase, PortfolioItem } from "./api/schemas";
import { formatToken, formatWhole } from "./format";
import { phaseAt, statusOf, type Status } from "./position";

export interface Card {
  item: PortfolioItem;
  phase: Phase;
  status: Status;
}

export interface Sections {
  needsAction: Card[];
  borrowing: Card[];
  lending: Card[];
  /** lender offers waiting for a borrower */
  waiting: Card[];
  /** settled: paid out, or an orphaned borrower token after a default */
  done: Card[];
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

const nextAt = (c: Card) => c.status.next?.at ?? Number.MAX_SAFE_INTEGER;

export function portfolioSections(
  items: PortfolioItem[],
  c: PortfolioCtx,
): Sections {
  const s: Sections = {
    needsAction: [],
    borrowing: [],
    lending: [],
    waiting: [],
    done: [],
  };
  for (const item of items) {
    const card = cardOf(item, c);
    if (card.status.urgent) s.needsAction.push(card);
    else if (item.side === "borrower")
      (item.current && card.phase !== "ended" ? s.borrowing : s.done).push(
        card,
      );
    else if (card.phase === "waiting") s.waiting.push(card);
    else if (card.phase === "ended" || card.phase === "closed")
      s.done.push(card);
    else s.lending.push(card);
  }
  for (const list of [s.needsAction, s.borrowing, s.lending, s.waiting])
    list.sort((a, b) => nextAt(a) - nextAt(b));
  return s;
}

/** The next date across the borrower's live loans: "next repayment opens …". */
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
