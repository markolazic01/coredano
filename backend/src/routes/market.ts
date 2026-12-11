import type { Hono } from "hono";
import { z } from "zod";
import { parseAddress } from "../cardano/address.js";
import { ApiError } from "../http/errors.js";
import { parseInput } from "../http/validate.js";
import type { PriceService } from "../market/price.js";
import { KEPT_EPOCHS, stakingYieldPoints } from "../market/staking.js";
import type { Store } from "../store.js";

export interface MarketRoutesDeps {
  store: Store;
  price: PriceService;
}

const priceQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(180) });
const yieldQuery = z.object({
  epochs: z.coerce.number().int().min(1).max(KEPT_EPOCHS).default(10),
});
const rewardsQuery = z.object({ stake: z.string().min(1).max(200) });

/** A stake credential hash from a bech32 address (reward or base) or a bare 28-byte hex hash. */
function stakeHash(stake: string): string {
  if (/^[0-9a-f]{56}$/.test(stake)) return stake;
  const credential = parseAddress(stake)?.stake;
  if (!credential) throw new ApiError(400, "bad_request", "stake: not a stake credential");
  return credential.hash;
}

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

  app.get("/api/rewards", (c) => {
    const { stake } = parseInput(rewardsQuery, c.req.query());
    const perEpoch = deps.store.rewardsFor(stakeHash(stake));
    const total = perEpoch.reduce((sum, r) => sum + r.lovelace, 0n);
    return c.json({
      totalLovelace: total.toString(),
      perEpoch: perEpoch.map((r) => ({ epoch: r.epoch, lovelace: r.lovelace.toString() })),
    });
  });
}
