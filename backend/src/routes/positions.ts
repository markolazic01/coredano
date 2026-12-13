// INTERFACES.md section 4.2: config, price, offers, positions, stake, portfolio, pools, stats.
// Every answer comes from SQLite; none makes a chain call (backend/AGENTS.md).
import type { Hono } from "hono";
import { z } from "zod";
import { parseAddress } from "../cardano/address.js";
import type { Deployment } from "../deployment.js";
import type { Network } from "../domain.js";
import { ApiError } from "../http/errors.js";
import { parseInput } from "../http/validate.js";
import type { RiskRow } from "../risk.js";
import { isRepayable, phaseOf } from "../rules.js";
import type { PositionRow, PositionState, Store } from "../store.js";
import {
  eventViews,
  positionView,
  positionViews,
  priceView,
  quoteFor,
  settingsView,
  stakeSummary,
  type ViewContext,
} from "../views.js";

export interface PositionRoutesDeps {
  network: Network;
  store: Store;
  deployment: () => Deployment | null;
  /** The ledger's clock (LC-13): phases follow it, not the server's. */
  chainNow: () => number;
  /** True while the index may be missing or behind the chain (API-1). */
  syncing: () => boolean;
  /** docs/v1/backtest/risk.json, camelCased. */
  risk: RiskRow[];
  stakingRateEstimatePct: number;
  /** The protocol's default pool (DEFAULT_POOL), listed first by /api/pools. */
  defaultPool?: string | null;
}

/** INTERFACES.md section 6. */
export const EPOCH_LENGTH_MS: Record<Network, number> = {
  devnet: 60_000,
  preview: 86_400_000,
  preprod: 432_000_000,
};
export const EXPLORER_URL: Record<Network, string | null> = {
  devnet: null,
  preview: "https://preview.cardanoscan.io",
  preprod: "https://preprod.cardanoscan.io",
};
export const PRESETS = { termDays: [30, 90, 180], ratioBps: [25_000, 30_000, 40_000] };

const MAX_ADDRESSES = 20;
const digits = z.string().regex(/^\d{1,40}$/, "expected a decimal amount");
const offersQuery = z.object({
  ratio: z.coerce.number().int().min(1).max(1_000_000).optional(),
  termDays: z.coerce.number().int().min(1).max(100_000).optional(),
  end: z.enum(["payBack", "keepLending", "renewable"]).optional(),
  minAmount: digits.optional(),
  maxAmount: digits.optional(),
});
const positionsQuery = z.object({
  state: z.enum(["offer", "active", "ended", "closed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^\d{1,15}$/, "expected a cursor from a previous page")
    .optional(),
});
const idParam = z.object({ id: z.string().regex(/^[0-9a-f]{56}$/, "expected a 28-byte hex id") });
const addressList = z.array(z.string().min(1).max(200)).min(1).max(MAX_ADDRESSES);

export function positionRoutes(app: Hono, deps: PositionRoutesDeps): void {
  const deploymentOr503 = (): Deployment => {
    const deployment = deps.deployment();
    if (deployment === null) {
      throw new ApiError(503, "not_deployed", "no deployment file for this network yet");
    }
    return deployment;
  };
  const settings = () => deps.store.settings();
  const price = () => deps.store.price();
  const context = (): ViewContext => ({
    now: deps.chainNow(),
    deployment: deploymentOr503(),
    store: deps.store,
    risk: deps.risk,
    stakingRateEstimatePct: deps.stakingRateEstimatePct,
    settings: settings(),
  });
  const rowOr404 = (id: string): PositionRow => {
    const row = deps.store.getPosition(id);
    if (row === null) throw new ApiError(404, "not_found", "no such position");
    return row;
  };

  app.get("/api/config", (c) => {
    const deployment = deploymentOr503();
    const live = settings();
    return c.json({
      network: deps.network,
      dayMs: deployment.dayMs,
      deployment,
      settings: live === null ? null : settingsView(live),
      presets: PRESETS,
      risk: deps.risk,
      stakingRateEstimatePct: deps.stakingRateEstimatePct,
      epochLengthMs: EPOCH_LENGTH_MS[deps.network],
      explorerUrl: EXPLORER_URL[deps.network],
    });
  });

  app.get("/api/price", (c) => {
    const ctx = context();
    const state = price();
    // No record indexed yet (a fresh deployment, or the indexer just started) is a normal
    // state, not an error: null, and the app treats it like a stale price.
    if (state === null) return c.json(null);
    return c.json(priceView(state, ctx));
  });

  app.get("/api/offers", (c) => {
    const q = parseInput(offersQuery, c.req.query());
    const ctx = context();
    const state = price();
    const min = q.minAmount === undefined ? null : BigInt(q.minAmount);
    const max = q.maxAmount === undefined ? null : BigInt(q.maxAmount);
    const rows = deps.store.offers().filter((row) => {
      const d = row.position.datum;
      if (d.state !== "offer" || phaseOf(d, ctx.now) !== "waiting") return false;
      // SM-C06: an offer too small to repay is never listed (external review 2).
      if (!isRepayable(row.position.reserveLovelace)) return false;
      const t = d.terms;
      if (q.ratio !== undefined && t.ratioBps !== q.ratio) return false;
      if (q.termDays !== undefined && t.termMs !== q.termDays * ctx.deployment.dayMs) return false;
      if (q.end !== undefined && t.end.kind !== q.end) return false;
      if (min !== null && t.principalAmount < min) return false;
      if (max !== null && t.principalAmount > max) return false;
      return true;
    });
    const views = positionViews(rows, ctx);
    const offers = rows.map((row, i) => ({
      ...views[i],
      quote: quoteFor(row.position.datum.terms, state, ctx),
    }));
    return c.json({
      offers,
      price: state === null ? null : priceView(state, ctx),
      syncing: deps.syncing(),
    });
  });

  app.get("/api/positions", (c) => {
    const q = parseInput(positionsQuery, c.req.query());
    const ctx = context();
    const rows = deps.store.listPositions({
      ...(q.state === undefined ? {} : { state: q.state satisfies PositionState }),
      limit: q.limit + 1,
      ...(q.cursor === undefined ? {} : { before: Number(q.cursor) }),
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return c.json({
      positions: positionViews(page, ctx),
      next: rows.length > q.limit && last !== undefined ? String(last.seq) : null,
      syncing: deps.syncing(),
    });
  });

  app.get("/api/positions/:id", (c) => {
    const { id } = parseInput(idParam, c.req.param());
    const ctx = context();
    const row = rowOr404(id);
    return c.json({ ...positionView(row, ctx), events: eventViews(deps.store.events(id)) });
  });

  app.get("/api/positions/:id/stake", (c) => {
    const { id } = parseInput(idParam, c.req.param());
    context();
    const row = rowOr404(id);
    const hash = row.position.stake.scriptHash;
    const perEpoch = deps.store.stakeRewards(hash);
    return c.json({
      ...stakeSummary(row, deps.store.viewData([row])),
      perEpoch: perEpoch.map((r) => ({ epoch: r.epoch, lovelace: r.lovelace.toString() })),
      withdrawals: deps.store.withdrawals(hash).map((w) => ({
        txHash: w.txHash,
        time: w.time,
        lovelace: w.lovelace.toString(),
        treasuryLovelace: w.treasuryLovelace.toString(),
      })),
      firstRewardEpoch: perEpoch.find((r) => r.lovelace > 0n)?.epoch ?? null,
    });
  });

  app.get("/api/portfolio", (c) => {
    const addresses = parseInput(addressList, c.req.queries("address") ?? []);
    const byPayment = new Map<string, string>();
    for (const address of addresses) {
      const payment = parseAddress(address)?.payment?.hash;
      if (payment === undefined)
        throw new ApiError(400, "bad_request", "address: not a payment address");
      if (!byPayment.has(payment)) byPayment.set(payment, address);
    }
    const ctx = context();
    const items = deps.store.holdingsOf([...byPayment.keys()]).flatMap((h) => {
      const row = deps.store.getPosition(h.positionId);
      if (row === null) return [];
      const payment = parseAddress(h.address)?.payment?.hash ?? "";
      const heldBy = addresses.includes(h.address)
        ? h.address
        : (byPayment.get(payment) ?? h.address);
      const d = row.position.datum;
      const token = h.side === "borrower" ? deps.store.borrowerToken(h.unit) : null;
      const current =
        h.side === "lender"
          ? row.state !== "closed"
          : row.state === "active" &&
            d.state === "active" &&
            row.position.units.borrower === h.unit;
      return [
        {
          side: h.side,
          unit: h.unit,
          heldBy,
          positionId: row.id,
          cycle: token?.cycle ?? null,
          current,
          position: positionView(row, ctx),
        },
      ];
    });
    return c.json({ items, syncing: deps.syncing() });
  });

  // Owner decision (12 Dec): no pool picker; the app delegates new offers to pools[0].
  app.get("/api/pools", (c) => {
    const all = deps.store.pools();
    const d = deps.defaultPool ?? null;
    const isDefault = (p: { id: string; hex: string }) => d !== null && (p.id === d || p.hex === d);
    return c.json({ pools: [...all.filter(isDefault), ...all.filter((p) => !isDefault(p))] });
  });

  app.get("/api/stats", (c) =>
    c.json({ ...deps.store.stats(deps.chainNow()), syncing: deps.syncing() }),
  );
}
