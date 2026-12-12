// The price updater (spec 4.3, SM-PR02, SM-PR04): quote from at least two sources, then
// propose on a move of more than PRICE_MOVE_BPS or a record older than PRICE_REFRESH_MS, and
// apply once next_apply is reached.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Fetch } from "../src/chain/blockfrost.js";
import type { PriceRecord } from "../src/domain.js";
import { createLogger } from "../src/logger.js";
import type { PriceState } from "../src/price/record.js";
import { SOURCES, median, quoteAdaUsd, recordFromUsd } from "../src/price/sources.js";
import { PriceUpdater, decide, fixedUsdSource, movedMoreThan } from "../src/price/updater.js";

const logger = createLogger("silent");
const rec = (num: bigint, asOf = 0): PriceRecord => ({ num, den: 1n, asOf });
const state = (
  current: PriceRecord,
  next: PriceRecord | null = null,
  nextApply: number | null = null,
): PriceState => ({
  current,
  next,
  nextApply,
});

describe("sources", () => {
  const answers: Record<string, unknown> = {
    [SOURCES.coingecko.url]: { cardano: { usd: 0.45 } },
    [SOURCES.binance.url]: { symbol: "ADAUSDT", price: "0.47000000" },
    [SOURCES.kraken.url]: { error: [], result: { ADAUSD: { c: ["0.46", "100"] } } },
  };
  const fetchFrom =
    (down: string[] = []): Fetch =>
    (url) => {
      if (down.some((d) => url.includes(d)))
        return Promise.resolve(new Response("{}", { status: 502 }));
      return Promise.resolve(Response.json(answers[url]));
    };

  it("SM-PR04 is the median of the sources that answered", async () => {
    const q = await quoteAdaUsd({
      sources: ["coingecko", "binance", "kraken"],
      fixedUsd: null,
      fetch: fetchFrom(),
    });
    expect(q.usd).toBe(0.46);
    expect(q.quotes.map((x) => x.source)).toEqual(["coingecko", "binance", "kraken"]);
  });

  it("SM-PR04 takes two sources (their mean), refuses one", async () => {
    const two = await quoteAdaUsd({
      sources: ["coingecko", "binance", "kraken"],
      fixedUsd: null,
      fetch: fetchFrom(["kraken"]),
    });
    expect(two.usd).toBeCloseTo(0.46);
    await expect(
      quoteAdaUsd({
        sources: ["coingecko", "binance", "kraken"],
        fixedUsd: null,
        fetch: fetchFrom(["kraken", "binance"]),
      }),
    ).rejects.toThrow(/only 1 of 3 price sources answered; need 2/);
  });

  it("refuses malformed answers as a failed source", async () => {
    const bad: Fetch = (url) =>
      Promise.resolve(
        Response.json(
          url.includes("kraken") ? { error: ["EQuery"], result: {} } : { cardano: { usd: -1 } },
        ),
      );
    await expect(
      quoteAdaUsd({ sources: ["coingecko", "kraken"], fixedUsd: null, fetch: bad }),
    ).rejects.toThrow(/only 0/);
    const empty: Fetch = () => Promise.resolve(Response.json({ error: [], result: {} }));
    await expect(
      quoteAdaUsd({ sources: ["kraken", "kraken"], fixedUsd: null, fetch: empty }),
    ).rejects.toThrow(/only 0/);
  });

  it("a fixed price (devnet) is used alone, without calling any source", async () => {
    const never: Fetch = () => Promise.reject(new Error("no network"));
    expect(await quoteAdaUsd({ sources: ["coingecko"], fixedUsd: 0.5, fetch: never })).toEqual({
      usd: 0.5,
      quotes: [{ source: "fixed", usd: 0.5 }],
    });
  });

  it("median of odd and even lists; none of nothing", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(() => median([])).toThrow(RangeError);
  });

  it("recordFromUsd: whole principal units per ADA to a micro-dollar, reduced", () => {
    expect(recordFromUsd(0.45, 6, 7)).toEqual({ num: 450_000n, den: 1n, asOf: 7 });
    expect(recordFromUsd(0.4567891, 0, 1)).toEqual({ num: 456_789n, den: 1_000_000n, asOf: 1 });
    expect(() => recordFromUsd(0, 6, 1)).toThrow(RangeError);
    expect(() => recordFromUsd(0.0000001, 6, 1)).toThrow(RangeError);
  });
});

describe("decide", () => {
  const base = { now: 1_000_000, moveBps: 50, refreshMs: 300_000 };

  it("does nothing before a record exists (deploy creates it)", () => {
    expect(decide({ ...base, state: null, quote: rec(1n) })).toEqual({
      action: "none",
      reason: "no-record",
    });
  });

  it("SM-PR04 proposes on a move of more than 0.5%, not at exactly 0.5%", () => {
    const s = state(rec(1_000_000n, base.now));
    expect(decide({ ...base, state: s, quote: rec(1_005_000n) })).toEqual({
      action: "none",
      reason: "fresh",
    });
    expect(decide({ ...base, state: s, quote: rec(1_005_001n) })).toMatchObject({
      action: "propose",
      reason: "moved",
    });
    expect(decide({ ...base, state: s, quote: rec(994_999n) })).toMatchObject({
      action: "propose",
      reason: "moved",
    });
  });

  it("SM-PR04 refreshes a record 5 minutes old, not one a millisecond younger", () => {
    const s = (asOf: number) => state(rec(1_000_000n, asOf));
    expect(decide({ ...base, state: s(base.now - 299_999), quote: rec(1_000_000n) }).action).toBe(
      "none",
    );
    expect(decide({ ...base, state: s(base.now - 300_000), quote: rec(1_000_000n) })).toMatchObject(
      {
        action: "propose",
        reason: "refresh",
      },
    );
  });

  it("SM-PR02 applies a pending proposal at next_apply, waits before it", () => {
    const s = state(rec(1n), rec(2n), base.now + 1);
    expect(decide({ ...base, state: s, quote: rec(9n) })).toEqual({
      action: "wait",
      until: base.now + 1,
    });
    expect(decide({ ...base, now: base.now + 1, state: s, quote: rec(9n) })).toEqual({
      action: "apply",
    });
    expect(decide({ ...base, state: state(rec(1n), rec(2n), null), quote: rec(9n) })).toEqual({
      action: "apply",
    });
  });

  it("movedMoreThan is exact for any fraction (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.integer({ min: 0, max: 10_000 }),
        (c, q, bps) => {
          const exact = Math.abs(Number(q) - Number(c)) / Number(c) > bps / 10_000;
          const diff = q > c ? q - c : c - q;
          // Skip floating-point ties; the bigint answer is the reference there.
          if (diff * 10_000n === BigInt(bps) * c) return;
          expect(movedMoreThan({ num: c, den: 1n }, { num: q, den: 1n }, bps)).toBe(exact);
        },
      ),
      { seed: 5 },
    );
    expect(movedMoreThan({ num: 2n, den: 4n }, { num: 1n, den: 2n }, 0)).toBe(false);
  });
});

function updater(
  opts: { enabled?: boolean; failQuote?: boolean; failSubmit?: boolean; publisher?: boolean } = {},
) {
  let now = 10_000_000;
  let chain: PriceState | null = state(rec(450_000n, now - 1000));
  const sent: string[] = [];
  const quotes: number[] = [];
  const u = new PriceUpdater({
    enabled: opts.enabled ?? true,
    publisher:
      opts.publisher === false
        ? null
        : {
            propose: (r) => {
              if (opts.failSubmit === true) return Promise.reject(new Error("submit refused"));
              sent.push(`propose ${String(r.num)}@${String(r.asOf)}`);
              return Promise.resolve("p");
            },
            apply: () => {
              sent.push("apply");
              return Promise.resolve("a");
            },
          },
    state: () => chain,
    quote: (asOf) => {
      quotes.push(asOf);
      if (opts.failQuote === true)
        return Promise.reject(new Error("only 1 of 3 price sources answered"));
      return Promise.resolve(rec(500_000n, asOf));
    },
    now: () => now,
    moveBps: 50,
    refreshMs: 300_000,
    inFlightMs: 60_000,
    logger,
  });
  return {
    u,
    sent,
    quotes,
    setChain: (s: PriceState | null) => (chain = s),
    advance: (ms: number) => (now += ms),
    now: () => now,
  };
}

describe("PriceUpdater", () => {
  it("SM-PR04 proposes a moved price at a whole-second as_of, then applies it", async () => {
    const t = updater();
    t.advance(1234);
    const r = await t.u.runOnce();
    expect(r).toMatchObject({ decision: { action: "propose", reason: "moved" }, txHash: "p" });
    expect(t.sent).toEqual(["propose 500000@10001000"]);
    t.setChain(state(rec(450_000n), rec(500_000n, 10_001_000), t.now()));
    expect((await t.u.runOnce()).decision).toEqual({ action: "apply" });
    expect(t.sent).toEqual(["propose 500000@10001000", "apply"]);
    expect(t.u.status()).toMatchObject({ state: "ok", lastError: null });
  });

  it("does not send twice while its transaction is not indexed yet, then retries after the window", async () => {
    const t = updater();
    await t.u.runOnce();
    expect((await t.u.runOnce()).decision).toEqual({ action: "none", reason: "in-flight" });
    t.advance(60_000);
    await t.u.runOnce();
    expect(t.sent).toHaveLength(2);
  });

  it("goes on as soon as the indexed record changes", async () => {
    const t = updater();
    await t.u.runOnce();
    t.setChain(state(rec(500_000n, t.now())));
    expect((await t.u.runOnce()).decision).toEqual({ action: "none", reason: "fresh" });
  });

  it("SM-PR04 reports a quote failure in health and sends nothing", async () => {
    const t = updater({ failQuote: true });
    expect(await t.u.job()).toBe("empty");
    expect(t.sent).toEqual([]);
    expect(t.u.status()).toMatchObject({
      state: "error",
      lastError: "only 1 of 3 price sources answered",
    });
  });

  it("reports a refused submission and retries next run", async () => {
    const t = updater({ failSubmit: true });
    await t.u.runOnce();
    expect(t.u.status().state).toBe("error");
    expect((await t.u.runOnce()).decision).toBeNull();
  });

  it("is off when disabled or without a signer", async () => {
    for (const t of [updater({ enabled: false }), updater({ publisher: false })]) {
      expect(await t.u.runOnce()).toEqual({ decision: null, txHash: null });
      expect(t.u.status()).toEqual({ state: "off", lastRunAt: null, lastError: null });
      expect(t.quotes).toEqual([]);
    }
  });

  it("does nothing before the record exists", async () => {
    const t = updater();
    t.setChain(null);
    expect((await t.u.runOnce()).decision).toEqual({ action: "none", reason: "no-record" });
    expect(await t.u.job()).toBe("ok");
  });
});

describe("fixedUsdSource (devnet switch)", () => {
  it("reads the price from the switch file, else the configured one", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-price-"));
    const path = join(dir, "price-fixed-usd");
    const read = fixedUsdSource(path, 0.45);
    expect(read()).toBe(0.45);
    writeFileSync(path, "0.31\n");
    expect(read()).toBe(0.31);
    writeFileSync(path, "cheap");
    expect(read()).toBe(0.45);
    writeFileSync(path, "-1");
    expect(fixedUsdSource(path, null)()).toBeNull();
  });
});
