// The REST view shapes of INTERFACES.md section 4.1, built from SQLite rows. Amounts are decimal
// strings in base units, times POSIX ms.
import type { Deployment } from "./deployment.js";
import type {
  ActionId,
  Fraction,
  LoanTerms,
  Phase,
  Position,
  PriceRecord,
  ProtocolSettings,
} from "./domain.js";
import type { PriceState } from "./price/record.js";
import { adaPrice } from "./price/record.js";
import { riskOf, type RiskRow, type RiskView } from "./risk.js";
import {
  actionsOf,
  claimFrom,
  collateralFor,
  phaseOf,
  renewal,
  repayWindow,
  termDays,
} from "./rules.js";
import type { EventRow, PositionRow, Store, ViewData } from "./store.js";
import type { EventDetail, EventType } from "./transitions.js";

export interface ViewContext {
  now: number;
  deployment: Deployment;
  store: Store;
  risk: RiskRow[];
  stakingRateEstimatePct: number;
  /** The live Settings, null until read (or without the SDK). */
  settings: ProtocolSettings | null;
}

export interface TermsView {
  principal: { policyId: string; assetName: string; ticker: string; decimals: number };
  principalAmount: string;
  ratioBps: number;
  minCollateralLovelace: string;
  termMs: number;
  termDays: number | null;
  end: LoanTerms["end"];
  rewardsTo: string | null;
  proceedsTo: string | null;
}

export interface StakeSummary {
  scriptHash: string;
  rewardAddress: string;
  registered: boolean;
  pool: string | null;
  drep: string | null;
  withdrawableLovelace: string;
  earnedLovelace: string;
  withdrawnLovelace: string;
}

export interface PositionView {
  id: string;
  state: "offer" | "active" | "ended" | "closed";
  phase: Phase;
  outcome: "repaid" | "defaulted" | "cancelled" | null;
  utxo: { txHash: string; outputIndex: number } | null;
  terms: TermsView;
  cycle: number;
  expiresAt: number | null;
  collateralLovelace: string | null;
  openedAt: number | null;
  due: number | null;
  repayFrom: number | null;
  claimFrom: number | null;
  renewal: { nextPeriodEnd: number; noticeBy: number } | null;
  clock: { repayWindowMs: number; graceMs: number; noticeMs: number } | null;
  holds: "nothing" | "proceeds" | "collateral" | null;
  value: { lovelace: string; principal: string };
  reserveLovelace: string;
  units: { state: string; lender: string; borrower: string | null };
  holders: { lender: string | null; borrower: string | null };
  stake: StakeSummary;
  risk: RiskView | null;
  estYieldPct: number | null;
  actions: { lender: ActionId[]; borrower: ActionId[]; anyone: ActionId[] };
  updatedAt: number;
}

export interface EventView {
  type: EventType;
  txHash: string;
  time: number;
  cycle: number;
  detail: EventDetail;
}

export interface PriceView {
  num: string;
  den: string;
  asOf: number;
  adaPrice: number;
  ageMs: number;
  fresh: boolean;
  maxAgeMs: number;
  pending: { num: string; den: string; applyAt: number } | null;
  source: "protocol";
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function termsView(t: LoanTerms, d: Deployment): TermsView {
  return {
    principal: {
      policyId: t.principal.policyId,
      assetName: t.principal.assetName,
      ticker: d.principal.ticker,
      decimals: d.principal.decimals,
    },
    principalAmount: t.principalAmount.toString(),
    ratioBps: t.ratioBps,
    minCollateralLovelace: t.minCollateralLovelace.toString(),
    termMs: t.termMs,
    termDays: termDays(t.termMs, d.dayMs),
    end: t.end,
    rewardsTo: t.rewardsTo,
    proceedsTo: t.proceedsTo,
  };
}

/**
 * How the last loan, or the offer, ended (INTERFACES.md 4.1), from the events: a repay (or a
 * repost) is "repaid", a claim "defaulted", a Close of an Offer "cancelled"; a running loan or a
 * fresh offer has none.
 */
export function outcomeOf(row: PositionRow, events: EventRow[]): PositionView["outcome"] {
  if (row.state === "closed" && row.position.datum.state === "offer") return "cancelled";
  let outcome: PositionView["outcome"] = null;
  for (const e of events) {
    if (e.type === "taken") outcome = null;
    else if (e.type === "repaid" || e.type === "reposted") outcome = "repaid";
    else if (e.type === "claimed") outcome = "defaulted";
  }
  return outcome;
}

export function stakeSummary(row: PositionRow, data: ViewData): StakeSummary {
  const { scriptHash, rewardAddress } = row.position.stake;
  const account = data.accounts.get(row.id);
  const withdrawable = account?.withdrawable ?? 0n;
  const withdrawn = data.withdrawn.get(scriptHash) ?? 0n;
  // QA-4: the reward history lags the account by an epoch or more, so what was ever earned is at
  // least what is withdrawable now plus what was withdrawn.
  const history = data.earned.get(scriptHash) ?? 0n;
  const earned = history > withdrawable + withdrawn ? history : withdrawable + withdrawn;
  return {
    scriptHash,
    rewardAddress,
    // SM-C05 / SM-X03: registered from Create to Close, when the provider can't say.
    registered: account?.registered ?? row.state !== "closed",
    pool: account?.pool ?? null,
    drep: account?.drep ?? null,
    withdrawableLovelace: withdrawable.toString(),
    earnedLovelace: earned.toString(),
    withdrawnLovelace: withdrawn.toString(),
  };
}

/** "about X% a year in ADA while lent" (spec 6): the staking-rate estimate times the ratio. */
export function estYieldPct(ratioBps: number, stakingRateEstimatePct: number): number {
  return round2((stakingRateEstimatePct * ratioBps) / 10_000);
}

/** Views of many rows, with their data read in bulk. */
export function positionViews(rows: PositionRow[], ctx: ViewContext): PositionView[] {
  const data = ctx.store.viewData(rows);
  return rows.map((row) => positionView(row, ctx, data));
}

export function positionView(
  row: PositionRow,
  ctx: ViewContext,
  data: ViewData = ctx.store.viewData([row]),
): PositionView {
  const p: Position = row.position;
  const d = p.datum;
  const closed = row.state === "closed";
  const events = data.events.get(row.id) ?? [];
  const stake = stakeSummary(row, data);
  const window = closed ? null : repayWindow(d);
  const days = termDays(d.terms.termMs, ctx.deployment.dayMs);
  const borrowerUnit = d.state === "active" && !closed ? p.units.borrower : null;
  return {
    id: row.id,
    state: row.state,
    phase: closed ? "closed" : phaseOf(d, ctx.now),
    outcome: outcomeOf(row, events),
    utxo: closed ? null : { txHash: p.utxo.txHash, outputIndex: p.utxo.outputIndex },
    terms: termsView(d.terms, ctx.deployment),
    cycle: d.cycle,
    expiresAt: d.state === "offer" ? d.expiresAt : null,
    collateralLovelace: d.state === "active" ? d.collateralLovelace.toString() : null,
    openedAt: d.state === "active" ? d.openedAt : null,
    due: d.state === "active" ? d.due : null,
    repayFrom: window?.from ?? null,
    claimFrom: closed ? null : claimFrom(d),
    renewal: closed ? null : renewal(d, ctx.now),
    clock: d.state === "active" ? { ...d.clock } : null,
    holds: d.state === "ended" ? d.holds : null,
    value: { lovelace: p.lovelace.toString(), principal: p.principalHeld.toString() },
    reserveLovelace: p.reserveLovelace.toString(),
    units: { state: p.units.state, lender: p.units.lender, borrower: borrowerUnit },
    holders: {
      lender: closed ? null : (data.holders.get(p.units.lender) ?? null),
      borrower: borrowerUnit === null ? null : (data.holders.get(borrowerUnit) ?? null),
    },
    stake,
    risk: riskOf(ctx.risk, d.terms.ratioBps, days),
    estYieldPct: estYieldPct(d.terms.ratioBps, ctx.stakingRateEstimatePct),
    actions: actionsOf(closed ? null : d, ctx.now, {
      paused: ctx.settings?.paused ?? null,
      withdrawableLovelace: BigInt(stake.withdrawableLovelace),
    }),
    updatedAt: row.updatedAt,
  };
}

/**
 * The events of a position, oldest first. A pool or vote delegation carried by a position
 * transaction (Create, Take, Repay) is part of that transaction's event, not a separate one.
 */
export function eventViews(events: EventRow[]): EventView[] {
  const moves = new Set(
    events.filter((e) => e.type !== "pool" && e.type !== "vote").map((e) => e.txHash),
  );
  return events
    .filter((e) => (e.type !== "pool" && e.type !== "vote") || !moves.has(e.txHash))
    .map((e) => ({
      type: e.type,
      txHash: e.txHash,
      time: e.time,
      cycle: e.cycle,
      detail: e.detail,
    }));
}

/** The price bounds and age limit in force: the live Settings, else the deployed values. */
export function priceLimits(ctx: Pick<ViewContext, "settings" | "deployment">): {
  maxAgeMs: number;
  min: Fraction;
  max: Fraction;
} {
  if (ctx.settings !== null) {
    return {
      maxAgeMs: ctx.settings.maxPriceAgeMs,
      min: ctx.settings.minPrice,
      max: ctx.settings.maxPrice,
    };
  }
  const p = ctx.deployment.params;
  return {
    maxAgeMs: p.maxPriceAgeMs,
    min: { num: BigInt(p.minPrice.num), den: BigInt(p.minPrice.den) },
    max: { num: BigInt(p.maxPrice.num), den: BigInt(p.maxPrice.den) },
  };
}

/** `min <= num/den <= max`, cross-multiplied (SM-T04). */
export function inBounds(
  p: Pick<PriceRecord, "num" | "den">,
  min: Fraction,
  max: Fraction,
): boolean {
  return p.num * min.den >= min.num * p.den && p.num * max.den <= max.num * p.den;
}

export function priceView(
  state: PriceState,
  ctx: Pick<ViewContext, "now" | "settings" | "deployment">,
): PriceView {
  const { maxAgeMs } = priceLimits(ctx);
  const c = state.current;
  const ageMs = Math.max(0, ctx.now - c.asOf);
  return {
    num: c.num.toString(),
    den: c.den.toString(),
    asOf: c.asOf,
    adaPrice: adaPrice(c, ctx.deployment.principal.decimals),
    ageMs,
    fresh: c.asOf <= ctx.now && ageMs <= maxAgeMs,
    maxAgeMs,
    pending:
      state.next === null
        ? null
        : {
            num: state.next.num.toString(),
            den: state.next.den.toString(),
            applyAt: state.nextApply ?? state.next.asOf,
          },
    source: "protocol",
  };
}

/**
 * What a borrower would lock at the current price (spec 4.1 Take); null when the price is not
 * fresh or outside the Settings bounds, because Take would then fail (EC-01, EC-02).
 */
export function quoteFor(
  terms: LoanTerms,
  state: PriceState | null,
  ctx: Pick<ViewContext, "now" | "settings" | "deployment">,
): { collateralLovelace: string; priceAsOf: number } | null {
  if (state === null) return null;
  const limits = priceLimits(ctx);
  const view = priceView(state, ctx);
  if (!view.fresh || !inBounds(state.current, limits.min, limits.max)) return null;
  return {
    collateralLovelace: collateralFor(terms, state.current).toString(),
    priceAsOf: state.current.asOf,
  };
}

/** ProtocolSettings with bigints as decimal strings (`SettingsView`, INTERFACES.md 4.2). */
export function settingsView(s: ProtocolSettings): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(s, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)),
  ) as Record<string, unknown>;
}
