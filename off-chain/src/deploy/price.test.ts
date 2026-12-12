// The price updater's I/O around the pure decision (SM-PR04): quotes from at
// least two sources, then propose or apply through the SDK builders.
import type { MeshWallet } from "@meshsdk/core";
import { describe, expect, it, vi } from "vitest";

import { readPrice } from "../yieldloan/chain.js";
import { addresses } from "../yieldloan/test/fixtures.js";
import { Scenario } from "../yieldloan/test/scenario.js";
import { fetchAdaUsd, PRICE_SOURCES, updatePriceOnce } from "./price.js";

const answers: Record<string, unknown> = {
  [PRICE_SOURCES.coingecko?.url ?? ""]: { cardano: { usd: 0.5 } },
  [PRICE_SOURCES.binance?.url ?? ""]: { price: "0.52" },
  [PRICE_SOURCES.kraken?.url ?? ""]: { result: { ADAUSD: { c: ["0.54", "1"] } } },
};
const get = (url: string) =>
  url in answers ? Promise.resolve(answers[url]) : Promise.reject(new Error("down"));

describe("SM-PR04 fetchAdaUsd", () => {
  it("SM-PR04 the median of the sources that answer", async () => {
    expect(await fetchAdaUsd(["coingecko", "binance", "kraken"], get)).toBe(0.52);
    expect(await fetchAdaUsd(["coingecko", "kraken"], get)).toBeCloseTo(0.52);
  });

  it("SM-PR04 one source only (others down, unknown or garbage) gives no price", async () => {
    expect(await fetchAdaUsd(["coingecko"], get)).toBeNull();
    expect(await fetchAdaUsd(["coingecko", "nosuch"], get)).toBeNull();
    const garbage = (url: string) =>
      url.includes("kraken") ? Promise.resolve({ result: {} }) : get(url);
    expect(await fetchAdaUsd(["coingecko", "kraken"], garbage)).toBeNull();
    const down = () => Promise.reject(new Error("down"));
    expect(await fetchAdaUsd(["coingecko", "binance"], down)).toBeNull();
  });
});

describe("SM-PR04 updatePriceOnce", () => {
  const walletOf = (s: Scenario) =>
    ({
      getChangeAddress: () => Promise.resolve(addresses.keeper),
      getUtxos: () => Promise.resolve(s.wallet("keeper").walletUtxos),
    }) as unknown as MeshWallet;

  it("SM-PR04 proposes on a move, then applies once next_apply passes", async () => {
    const s = new Scenario();
    const submit = vi.fn((tx: Parameters<typeof s.chain.apply>[0]) => {
      s.chain.apply(tx);
      return Promise.resolve("ok");
    });
    const deps = {
      ctx: s.ctx,
      wallet: walletOf(s),
      decimals: 6,
      quote: () => Promise.resolve(0.6),
      submit,
    };
    const proposed = await updatePriceOnce(deps);
    expect(proposed.action).toBe("propose");
    expect((await readPrice(s.ctx)).next?.num).toBe(600_000n);
    expect((await updatePriceOnce(deps)).action).toBe("none");
    s.advance(120_000, true);
    expect((await updatePriceOnce(deps)).action).toBe("apply");
    expect((await readPrice(s.ctx)).price.num).toBe(600_000n);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("SM-PR04 no move, or no quote, submits nothing", async () => {
    const s = new Scenario();
    const submit = vi.fn(() => Promise.resolve("never"));
    const base = { ctx: s.ctx, wallet: walletOf(s), decimals: 6, submit };
    expect((await updatePriceOnce({ ...base, quote: () => Promise.resolve(0.5) })).action).toBe(
      "none",
    );
    expect((await updatePriceOnce({ ...base, quote: () => Promise.resolve(null) })).action).toBe(
      "none",
    );
    expect(submit).not.toHaveBeenCalled();
  });
});
