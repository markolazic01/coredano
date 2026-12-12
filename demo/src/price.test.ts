// DM-PRC-*: the demo's price record handling.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import {
  collateralFor,
  FALLBACK_USD,
  keeperAction,
  parseTarget,
  priceAction,
  PriceError,
  recordFor,
  REFRESH_MS,
  staleRecord,
  usdOf,
  withinBounds,
} from "./price.js";

const fallback = recordFor(FALLBACK_USD, 6, 0);

void describe("demo price", () => {
  void it("DM-PRC-01 passes: $0.45 is 450000 tUSDC units per ADA, inside the bounds", () => {
    const r = recordFor(0.45, 6, 7);
    assert.deepEqual(r, { num: 450_000_000n, den: 1_000n, asOf: 7 });
    assert.equal(usdOf(r), 0.45);
    assert.ok(withinBounds({ num: 10_000n, den: 1n }));
    assert.ok(withinBounds({ num: 100_000_000n, den: 1n }));
  });

  void it("DM-PRC-01 fails: zero, negative, below $0.01 or above $100", () => {
    assert.throws(() => recordFor(0, 6, 0), PriceError);
    assert.throws(() => recordFor(-1, 6, 0), PriceError);
    assert.throws(() => recordFor(0.009, 6, 0), /outside/);
    assert.throws(() => recordFor(100.01, 6, 0), /outside/);
    assert.ok(!withinBounds({ num: 9_999n, den: 1n }));
    assert.ok(!withinBounds({ num: 1n, den: 0n }));
  });

  void it("DM-PRC-02 passes: seed when none, set to a target, refresh when old, else nothing", () => {
    const cur = { num: "450000000", den: "1000", asOf: 1_000 };
    assert.equal(priceAction(null, 5, null, fallback).kind, "seed");
    assert.deepEqual(priceAction(null, 5, null, fallback), {
      kind: "seed",
      record: { ...fallback, asOf: 5 },
    });
    const target = recordFor(0.6, 6, 0);
    assert.deepEqual(priceAction(cur, 2_000, target, fallback), {
      kind: "set",
      record: { ...target, asOf: 2_000 },
    });
    assert.deepEqual(priceAction(cur, 1_000 + REFRESH_MS, null, fallback), {
      kind: "refresh",
      record: { num: 450_000_000n, den: 1_000n, asOf: 1_000 + REFRESH_MS },
    });
    assert.deepEqual(priceAction(cur, 1_000 + REFRESH_MS - 1, null, fallback), { kind: "none" });
  });

  void it("DM-PRC-02 fails: an equal target (other den) is not a change, so nothing is proposed", () => {
    const cur = { num: "450000000", den: "1000", asOf: 1_000 };
    assert.deepEqual(priceAction(cur, 2_000, { num: 450_000n, den: 1n }, fallback), {
      kind: "none",
    });
  });

  void it("DM-PRC-02 stale: a stale record is older than the max age (EC-01)", () => {
    const r = staleRecord(fallback, 10_000_000);
    assert.ok(10_000_000 - r.asOf > 900_000);
  });

  void it("DM-PRC-03 passes: collateral rounds up and respects the floor (SM-T05)", () => {
    // 100 tUSDC at 300% and $0.45: 300 / 0.45 = 666.67 ADA, rounded up to the lovelace.
    const price = { num: 450_000_000n, den: 1_000n };
    assert.equal(collateralFor(100_000_000n, 30_000, 5_000_000n, price), 666_666_667n);
    assert.equal(collateralFor(1_000_000n, 25_000, 50_000_000n, price), 50_000_000n);
  });

  void it("DM-PRC-03 fails: one lovelace less, or floor rounding, is not the spec value", () => {
    const price = { num: 450_000_000n, den: 1_000n };
    const c = collateralFor(100_000_000n, 30_000, 0n, price);
    assert.notEqual(c, 666_666_666n);
    assert.throws(() => collateralFor(1n, 30_000, 0n, { num: 0n, den: 1n }), PriceError);
  });

  void it("DM-PRC-03 property: the collateral is worth at least ratio × principal, by under 1 lovelace", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1_000_000n, max: 10n ** 12n }),
        fc.integer({ min: 25_000, max: 50_000 }),
        fc.bigInt({ min: 10_000n, max: 100_000_000n }),
        (principal, ratio, num) => {
          const c = collateralFor(principal, ratio, 0n, { num, den: 1n });
          // value of c lovelace in principal units = c × num / 1e6
          assert.ok(c * num * 10_000n >= principal * BigInt(ratio) * 1_000_000n);
          assert.ok((c - 1n) * num * 10_000n < principal * BigInt(ratio) * 1_000_000n);
        },
      ),
      { seed: 3, numRuns: 300 },
    );
  });
});

void describe("price keeper", () => {
  const cur = (usd: number, asOf: number) => {
    const r = recordFor(usd, 6, asOf);
    return { num: r.num.toString(), den: r.den.toString(), asOf };
  };
  const none = { usd: null, stale: false };

  void it("DM-PRC-04 passes: target, stale on request, then fresh again", () => {
    assert.equal(keeperAction(null, 0, none, 6).kind, "seed");
    assert.equal(keeperAction(cur(0.45, 0), 1_000, { usd: 0.5, stale: false }, 6).kind, "set");
    const stale = keeperAction(cur(0.45, 0), 1_000, { usd: null, stale: true }, 6);
    assert.equal(stale.kind, "set");
    assert.ok(1_000 - stale.record.asOf > 900_000);
    // Already stale with the same value: leave it.
    assert.deepEqual(keeperAction(cur(0.45, -1_000_000), 0, { usd: null, stale: true }, 6), {
      kind: "none",
    });
    // Stale lifted: refresh at once, not after REFRESH_MS.
    const back = keeperAction(cur(0.45, -1_000_000), 0, none, 6);
    assert.equal(back.kind, "refresh");
    assert.equal(back.record.asOf, 0);
  });

  void it("DM-PRC-04 fails: a malformed target file means no target", () => {
    assert.deepEqual(parseTarget(null), none);
    assert.deepEqual(parseTarget({ usd: "0.5", stale: "yes" }), none);
    assert.deepEqual(parseTarget({ usd: -1 }), none);
    assert.deepEqual(parseTarget({ usd: 0.5, stale: true }), { usd: 0.5, stale: true });
    assert.deepEqual(keeperAction(cur(0.45, 0), 1_000, none, 6), { kind: "none" });
  });
});
