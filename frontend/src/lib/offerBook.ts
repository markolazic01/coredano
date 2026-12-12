// The offer book (spec/v1.md 7, Borrow): who can fill which offer and why not,
// "Best for you", filters and sorting. Pure, so the rules carry properties.
import type { OfferRow, RiskLabel } from "./api/schemas";
import { collateralFor, type PriceFraction } from "./loan";
import { SUBMIT_MARGIN_MS } from "./position";

/** Fee (~0.5) + min-UTxO for the received tUSDC and the borrower token (~1.5). */
export const NETWORK_COSTS_LOVELACE = 2_000_000n;

/** The collateral floor the app's Lend form sets on new offers (Lend.tsx MIN_COLLATERAL_LOVELACE). */
export const APP_MIN_COLLATERAL_LOVELACE = 5_000_000n;

/** What the borrower's wallet can spend, read from its UTxOs (never the stake balance). */
export interface WalletFunds {
  spendableLovelace: bigint;
  hasCollateral: boolean;
  address: string;
}

export interface BookContext {
  now: number;
  paused: boolean;
  /** the published price is fresh enough to take an offer (spec 4.3) */
  priceFresh: boolean;
  /** null: no wallet connected */
  wallet: WalletFunds | null;
  wrongNetwork: boolean;
  /** position ids with a transaction in flight */
  pending: ReadonlySet<string>;
}

/** Why a row cannot be taken; the first that applies wins. */
export type Fillability =
  | { kind: "fillable" }
  | { kind: "no-wallet" }
  | { kind: "wrong-network" }
  | { kind: "paused" }
  | { kind: "price-stale" }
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

export function fillability(offer: OfferRow, ctx: BookContext): Fillability {
  if (ctx.wallet === null) return { kind: "no-wallet" };
  if (ctx.wrongNetwork) return { kind: "wrong-network" };
  if (ctx.paused) return { kind: "paused" };
  if (!ctx.priceFresh || offer.quote === null) return { kind: "price-stale" };
  if (offer.expiresAt !== null && ctx.now >= offer.expiresAt - SUBMIT_MARGIN_MS)
    return { kind: "expiring" };
  if (offer.holders.lender === ctx.wallet.address) return { kind: "own" };
  if (ctx.pending.has(offer.id)) return { kind: "pending" };
  const need = offer.quote.collateralLovelace + NETWORK_COSTS_LOVELACE;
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

export type SortKey = "best" | "biggest" | "shortest" | "longest" | "safest";

export const SORT_LABELS: Record<SortKey, string> = {
  best: "Best for you",
  biggest: "Biggest",
  shortest: "Shortest",
  longest: "Longest",
  safest: "Safest",
};

export type EndFilter = "any" | "payBack" | "keepLending" | "renewable";

export interface BookFilter {
  /** the amount asked for; null ranks nothing */
  ask: bigint | null;
  /** network days, or null for any */
  termDays: number | null;
  /** basis points, or null for any */
  ratioBps: number | null;
  end: EndFilter;
}

export interface BookRow {
  offer: OfferRow;
  fill: Fillability;
}

const RISK_RANK: Record<RiskLabel, number> = {
  safe: 0,
  balanced: 1,
  aggressive: 2,
};
const riskRank = (o: OfferRow) => (o.risk ? RISK_RANK[o.risk.label] : 3);
const absBig = (n: bigint) => (n < 0n ? -n : n);
const cmpBig = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

/** Best for you: fillable first → closest amount → safer → shorter term. */
export function compareBest(ask: bigint | null) {
  return (a: BookRow, b: BookRow): number => {
    const fa = a.fill.kind === "fillable" ? 0 : 1;
    const fb = b.fill.kind === "fillable" ? 0 : 1;
    if (fa !== fb) return fa - fb;
    if (ask !== null) {
      const d = cmpBig(
        absBig(a.offer.terms.principalAmount - ask),
        absBig(b.offer.terms.principalAmount - ask),
      );
      if (d !== 0) return d;
    }
    const r = riskRank(a.offer) - riskRank(b.offer);
    if (r !== 0) return r;
    return a.offer.terms.termMs - b.offer.terms.termMs;
  };
}

function comparator(sort: SortKey, ask: bigint | null) {
  switch (sort) {
    case "best":
      return compareBest(ask);
    case "biggest":
      return (a: BookRow, b: BookRow) =>
        cmpBig(b.offer.terms.principalAmount, a.offer.terms.principalAmount);
    case "shortest":
      return (a: BookRow, b: BookRow) =>
        a.offer.terms.termMs - b.offer.terms.termMs;
    case "longest":
      return (a: BookRow, b: BookRow) =>
        b.offer.terms.termMs - a.offer.terms.termMs;
    case "safest":
      return (a: BookRow, b: BookRow) =>
        riskRank(a.offer) - riskRank(b.offer) ||
        b.offer.terms.ratioBps - a.offer.terms.ratioBps;
  }
}

/** Does an offer pass the filter chips? */
export function matches(o: OfferRow, f: BookFilter): boolean {
  return (
    (f.termDays === null || o.terms.termDays === f.termDays) &&
    (f.ratioBps === null || o.terms.ratioBps === f.ratioBps) &&
    (f.end === "any" || o.terms.end.kind === f.end)
  );
}

export interface Book {
  /** rows to show, ranked */
  rows: BookRow[];
  /** offers the filters hide */
  hidden: number;
  /** the top fillable row of the filtered book, promoted to "Best for you" */
  best: BookRow | null;
  /** with a wallet and nothing fillable: the smallest ADA shortfall */
  closestShortLovelace: bigint | null;
}

/** Filters, ranks, and picks the best fillable offer. Only waiting offers are shown. */
export function buildBook(
  offers: OfferRow[],
  ctx: BookContext,
  opts: { filter: BookFilter; sort: SortKey; onlyFillable: boolean },
): Book {
  const live = offers.filter(
    (o) =>
      o.phase === "waiting" && (o.expiresAt === null || o.expiresAt > ctx.now),
  );
  const shown = live
    .filter((o) => matches(o, opts.filter))
    .map((offer) => ({ offer, fill: fillability(offer, ctx) }))
    .sort(comparator(opts.sort, opts.filter.ask));
  const filtering = opts.onlyFillable && ctx.wallet !== null;
  const rows = filtering
    ? shown.filter((r) => r.fill.kind === "fillable")
    : shown;
  const best =
    [...shown]
      .sort(compareBest(opts.filter.ask))
      .find((r) => r.fill.kind === "fillable") ?? null;
  const shorts = shown.flatMap((r) =>
    r.fill.kind === "need-ada" ? [r.fill.shortLovelace] : [],
  );
  const closestShortLovelace =
    ctx.wallet !== null && best === null && shorts.length > 0
      ? shorts.reduce((m, s) => (s < m ? s : m))
      : null;
  return {
    rows,
    hidden: live.length - rows.length,
    best,
    closestShortLovelace,
  };
}

/** Whole ADA, rounded up, so "Need 1 more ADA" never understates. */
export const adaCeil = (lovelace: bigint): bigint =>
  (lovelace + 999_999n) / 1_000_000n;

/**
 * The wallet card's "Max borrow": the most principal whose collateral at `ratioBps` and the
 * protocol price fits the spendable ADA after the network costs (the same bar as
 * `fillability`'s "need-ada"). The collateral floor applies: below it, nothing.
 */
export function maxBorrow(
  spendableLovelace: bigint,
  ratioBps: number,
  minCollateralLovelace: bigint,
  price: PriceFraction,
): bigint {
  const usable = spendableLovelace - NETWORK_COSTS_LOVELACE;
  if (usable < minCollateralLovelace || ratioBps <= 0) return 0n;
  if (price.num <= 0n || price.den <= 0n) return 0n;
  // collateralFor is a ceil, so p fits exactly when p × r × 1e6 × den <= usable × 1e4 × num.
  const p =
    (usable * 10_000n * price.num) /
    (BigInt(ratioBps) * 1_000_000n * price.den);
  return collateralFor(p, ratioBps, minCollateralLovelace, price) <= usable
    ? p
    : 0n;
}
