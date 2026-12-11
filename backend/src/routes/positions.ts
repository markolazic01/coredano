import type { Hono } from "hono";
import { z } from "zod";
import { parseAddress } from "../cardano/address.js";
import type { Deployment } from "../deployment.js";
import { ApiError } from "../http/errors.js";
import { parseInput } from "../http/validate.js";
import type { Store } from "../store.js";
import {
  eventView,
  loanSizePct,
  loanView,
  offerStatus,
  offerView,
  type ViewContext,
} from "../views.js";

export interface PositionRoutesDeps {
  store: Store;
  deployment: () => Deployment | null;
  /** The ledger's clock (LC-13): loan and offer status follow it, not the server's. */
  chainNow: () => number;
  /** The latest ADA price and when it was fetched; null before the first price. */
  adaUsd: () => { usd: number; at: number } | null;
  stakingApyPct: () => number | null;
  /** The live Settings' pause flag; null until read (LC-15). */
  paused: () => boolean | null;
  /** True while the index may be missing or behind the chain (API-1). */
  syncing: () => boolean;
}

const offersQuery = z.object({
  /** Smallest loan size, in percent of the collateral's value. */
  minLoanSize: z.coerce.number().min(0).max(1000).optional(),
  /** Longest term, in milliseconds. */
  term: z.coerce.number().int().positive().optional(),
  /** A lender's bech32 address: their own offers, expired ones included, matched by payment credential. */
  lender: z.string().min(1).max(200).optional(),
});
const loansQuery = z.object({ address: z.string().min(1).max(200) });
const nameParam = z.object({ name: z.string().regex(/^[0-9a-f]{64}$/, "expected 32-byte hex") });

export function positionRoutes(app: Hono, deps: PositionRoutesDeps): void {
  const context = (): ViewContext => {
    const deployment = deps.deployment();
    if (deployment === null) {
      throw new ApiError(503, "not_deployed", "no deployment file for this network yet");
    }
    return {
      now: deps.chainNow(),
      deployment,
      adaUsd: deps.adaUsd()?.usd ?? null,
      stakingApyPct: deps.stakingApyPct(),
    };
  };

  app.get("/api/config", (c) => {
    const ctx = context();
    const price = deps.adaUsd();
    const paused = deps.paused();
    return c.json({
      ...ctx.deployment,
      adaUsd: price?.usd ?? null,
      adaUsdAt: price === null ? null : new Date(price.at).toISOString(),
      // optional in INTERFACES.md: left out until the Settings UTxO was read
      ...(paused === null ? {} : { paused }),
    });
  });

  /** The market hides expired offers; a lender still sees theirs, to cancel them. */
  const offerRows = (lender: string | undefined, term: number | undefined, now: number) => {
    if (lender === undefined) {
      return deps.store.openOffers(term).filter((row) => offerStatus(row, now) === "open");
    }
    const payment = parseAddress(lender)?.payment?.hash;
    if (payment === undefined) {
      throw new ApiError(400, "bad_request", "lender: not a bech32 address");
    }
    return deps.store
      .openOffersOf(payment)
      .filter((row) => term === undefined || row.durationMs <= term);
  };

  app.get("/api/offers", (c) => {
    const q = parseInput(offersQuery, c.req.query());
    const ctx = context();
    if (q.minLoanSize !== undefined && ctx.adaUsd === null) {
      // Loan size needs a price; filtering without one would silently hide every offer (PRICE-1).
      throw new ApiError(503, "price_unavailable", "no ADA price yet to compute loan sizes");
    }
    const offers = offerRows(q.lender, q.term, ctx.now)
      .filter((row) => q.minLoanSize === undefined || (loanSizePct(row, ctx) ?? 0) >= q.minLoanSize)
      .map((row) => offerView(row, ctx));
    return c.json({ offers, syncing: deps.syncing() });
  });

  app.get("/api/loans", (c) => {
    const q = parseInput(loansQuery, c.req.query());
    const parsed = parseAddress(q.address);
    if (parsed === null) throw new ApiError(400, "bad_request", "address: not a bech32 address");
    const ctx = context();
    const loans = deps.store.loansFor(parsed.payment?.hash ?? null, parsed.stake?.hash ?? null);
    return c.json({
      asBorrower: loans.asBorrower.map((row) => loanView(row, ctx)),
      asLender: loans.asLender.map((row) => loanView(row, ctx)),
      syncing: deps.syncing(),
    });
  });

  app.get("/api/positions/:name", (c) => {
    const { name } = parseInput(nameParam, c.req.param());
    const ctx = context();
    const row = deps.store.getPosition(name);
    if (row === null) throw new ApiError(404, "not_found", "no such position");
    const view = row.kind === "offer" ? offerView(row, ctx) : loanView(row, ctx);
    return c.json({ ...view, events: deps.store.events(name).map(eventView) });
  });

  app.get("/api/stats", (c) =>
    c.json({ ...deps.store.stats(deps.chainNow()), syncing: deps.syncing() }),
  );
}
