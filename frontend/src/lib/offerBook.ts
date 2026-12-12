// The offer book (UX_SPEC.md section 5): who can fill which offer and why not,
// "Best for you" ranking, and the "Only offers I can fill" filter. Pure, so the
// rules carry fast-check properties.
import type { OfferView } from "./api/schemas";

/** Fee (~0.5) + min-UTxO for the received tUSDC (~1.2) + margin. */
export const NETWORK_COSTS_LOVELACE = 2_000_000n;
export const MIN_COLLATERAL_LOVELACE = 5_000_000n;

/** What the borrower's wallet can spend, read from its UTxOs (never the stake balance). */
export interface WalletFunds {
  spendableLovelace: bigint;
  hasCollateral: boolean;
  address: string;
}

export interface BookContext {
  now: number;
  /** the widest accept validity range (Settings `maxValidityMs`) */
  maxValidityMs: number;
  paused: boolean;
  /** null: no wallet connected */
  wallet: WalletFunds | null;
  wrongNetwork: boolean;
  /** position names with a transaction in flight */
  pending: ReadonlySet<string>;
}

/** Why a row cannot be filled; the first that applies wins (section 5, Reason pill). */
export type Fillability =
  | { kind: "fillable" }
  | { kind: "no-wallet" }
  | { kind: "wrong-network" }
  | { kind: "paused" }
  | { kind: "expired" }
  | { kind: "expiring" }
  | { kind: "own" }
  | { kind: "pending" }
  | {
      kind: "need-ada";
      shortLovelace: bigint;
      needLovelace: bigint;
      haveLovelace: bigint;
    }
  | { kind: "no-collateral" };

export function fillability(offer: OfferView, ctx: BookContext): Fillability {
  if (ctx.wallet === null) return { kind: "no-wallet" };
  if (ctx.wrongNetwork) return { kind: "wrong-network" };
  if (ctx.paused) return { kind: "paused" };
  // LC-09: a backend that sends `status` says when an offer is no longer open.
  if (offer.status !== undefined && offer.status !== "open")
    return { kind: "expired" };
  if (offer.expiresAt !== null && offer.expiresAt <= ctx.now)
    return { kind: "expired" };
  if (
    offer.expiresAt === null ||
    ctx.now + ctx.maxValidityMs >= offer.expiresAt
  )
    return { kind: "expiring" };
  if (offer.lender.address === ctx.wallet.address) return { kind: "own" };
  if (ctx.pending.has(offer.name)) return { kind: "pending" };
  const need = offer.collateralLovelace + NETWORK_COSTS_LOVELACE;
  const have = ctx.wallet.spendableLovelace;
  if (have < need) {
    return {
      kind: "need-ada",
      shortLovelace: need - have,
      needLovelace: need,
      haveLovelace: have,
    };
  }
  if (!ctx.wallet.hasCollateral) return { kind: "no-collateral" };
  return { kind: "fillable" };
}

export type SortKey = "best" | "biggest" | "shortest" | "longest";

export const SORT_LABELS: Record<SortKey, string> = {
  best: "Best for you",
  biggest: "Biggest",
  shortest: "Shortest",
  longest: "Longest",
};

/** What the borrower asked for; null fields rank nothing. */
export interface Ask {
  principal: bigint | null;
  /** null: "Any" term */
  termMs: number | null;
}

export interface BookRow {
  offer: OfferView;
  fill: Fillability;
  /** the offer's term differs from the asked one (a tag, never a filter) */
  differentTerm: boolean;
}

const extraOf = (o: OfferView) => o.repayAmount - o.principalAmount;
const absBig = (n: bigint) => (n < 0n ? -n : n);
const cmpBig = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

function termDistance(o: OfferView, ask: Ask): number {
  return ask.termMs === null
    ? 0
    : Math.abs(Math.log(o.durationMs / ask.termMs));
}

/** Best for you: fillable first → closest term (log) → closest amount → lowest extra → lowest loan size. */
export function compareBest(ask: Ask) {
  return (a: BookRow, b: BookRow): number => {
    const fa = a.fill.kind === "fillable" ? 0 : 1;
    const fb = b.fill.kind === "fillable" ? 0 : 1;
    if (fa !== fb) return fa - fb;
    const td = termDistance(a.offer, ask) - termDistance(b.offer, ask);
    if (Math.abs(td) > 1e-9) return td;
    if (ask.principal !== null) {
      const ad = cmpBig(
        absBig(a.offer.principalAmount - ask.principal),
        absBig(b.offer.principalAmount - ask.principal),
      );
      if (ad !== 0) return ad;
    }
    const ed = cmpBig(extraOf(a.offer), extraOf(b.offer));
    if (ed !== 0) return ed;
    return (a.offer.loanSizePct ?? 100) - (b.offer.loanSizePct ?? 100);
  };
}

function comparator(sort: SortKey, ask: Ask) {
  switch (sort) {
    case "best":
      return compareBest(ask);
    case "biggest":
      return (a: BookRow, b: BookRow) =>
        cmpBig(b.offer.principalAmount, a.offer.principalAmount);
    case "shortest":
      return (a: BookRow, b: BookRow) =>
        a.offer.durationMs - b.offer.durationMs;
    case "longest":
      return (a: BookRow, b: BookRow) =>
        b.offer.durationMs - a.offer.durationMs;
  }
}

export interface Book {
  /** rows to show, ranked */
  rows: BookRow[];
  /** rows the filter hides */
  hidden: number;
  /** the top fillable row, promoted to "Best for you" */
  best: BookRow | null;
  /** with a wallet and nothing fillable: the smallest ADA shortfall */
  closestShortLovelace: bigint | null;
}

/** Ranks every offer (never hides by term) and applies the fillable-only filter. */
export function buildBook(
  offers: OfferView[],
  ctx: BookContext,
  opts: { ask: Ask; sort: SortKey; onlyFillable: boolean },
): Book {
  const all = offers
    .filter(
      (o) =>
        o.expiresAt === null ||
        o.expiresAt > ctx.now ||
        o.lender.address === ctx.wallet?.address,
    )
    .map((offer) => ({
      offer,
      fill: fillability(offer, ctx),
      differentTerm:
        opts.ask.termMs !== null && offer.durationMs !== opts.ask.termMs,
    }))
    .sort(comparator(opts.sort, opts.ask));
  // The filter needs a wallet to mean anything (section 5, Filter).
  const filtering = opts.onlyFillable && ctx.wallet !== null;
  const rows = filtering ? all.filter((r) => r.fill.kind === "fillable") : all;
  const best =
    [...all]
      .sort(compareBest(opts.ask))
      .find((r) => r.fill.kind === "fillable") ?? null;
  const shorts = all.flatMap((r) =>
    r.fill.kind === "need-ada" ? [r.fill.shortLovelace] : [],
  );
  const closestShortLovelace =
    ctx.wallet !== null && best === null && shorts.length > 0
      ? shorts.reduce((m, s) => (s < m ? s : m))
      : null;
  return { rows, hidden: all.length - rows.length, best, closestShortLovelace };
}

/** Whole ADA, rounded up, so "Need 1 more ADA" never understates. */
export const adaCeil = (lovelace: bigint): bigint =>
  (lovelace + 999_999n) / 1_000_000n;
