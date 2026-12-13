import type { Hono } from "hono";
import { z } from "zod";
import { parseInput } from "../http/validate.js";
import type { PriceService } from "../market/price.js";
import { KEPT_EPOCHS, stakingYieldPoints } from "../market/staking.js";
import type { Store } from "../store.js";

export interface MarketRoutesDeps {
  store: Store;
  price: PriceService;
}

const priceQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(365).default(180) });
const yieldQuery = z.strictObject({
  epochs: z.coerce.number().int().min(1).max(KEPT_EPOCHS).default(10),
});

export function marketRoutes(app: Hono, deps: MarketRoutesDeps): void {
  app.get("/api/market/ada-price", async (c) => {
    const { days } = parseInput(priceQuery, c.req.query());
    const series = await deps.price.history(days);
    return c.json({
      points: series.points.map((p) => ({ t: new Date(p.t).toISOString(), usd: p.usd })),
      fetchedAt: new Date(series.fetchedAt).toISOString(),
      stale: series.stale,
    });
  });

  app.get("/api/market/staking-yield", (c) => {
    const { epochs } = parseInput(yieldQuery, c.req.query());
    return c.json({ points: stakingYieldPoints(deps.store, epochs) });
  });
}
