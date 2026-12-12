// The offer book (spec/v1.md 7, Borrow; UC2): who can take which offer, the
// filters, the sorting and "Best for you".
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { offerRow } from "../test/views";
import { MOCK_ADDRESS, MOCK_LENDER, MOCK_NOW } from "./api/mocks/fixtures";
import type { FixtureKey } from "./api/mocks/ids";
import type { OfferRow } from "./api/schemas";
import {
  adaCeil,
  buildBook,
  compareBest,
  fillability,
  matches,
  maxBorrow,
  NETWORK_COSTS_LOVELACE,
  SORT_LABELS,
  type BookContext,
  type BookFilter,
  type SortKey,
} from "./offerBook";
import { collateralFor } from "./loan";
import { SUBMIT_MARGIN_MS } from "./position";

const ADA = 1_000_000n;
const BOOK: FixtureKey[] = [
  "book-safe",
  "book-renewable",
  "book-keep",
  "book-small",
  "book-big",
  "lender-waiting",
  "lender-reposted",
];
const offers = (): OfferRow[] => BOOK.map((k) => offerRow(k));
const safe = offerRow("book-safe");
const need = (o: OfferRow) =>
  (o.quote?.collateralLovelace ?? 0n) + NETWORK_COSTS_LOVELACE;

const ctx = (o: Partial<BookContext> = {}): BookContext => ({
  now: MOCK_NOW,
  paused: false,
  priceFresh: true,
  wallet: {
    spendableLovelace: 10_000n * ADA,
    hasCollateral: true,
    address: MOCK_ADDRESS,
  },
  wrongNetwork: false,
  pending: new Set(),
  ...o,
});
const ANY: BookFilter = {
  ask: null,
  termDays: null,
  ratioBps: null,
  end: "any",
};

describe("fillability: the first reason that applies wins (UC2)", () => {
  it("fillable with enough ADA plus network costs and a collateral UTxO", () => {
    expect(
      fillability(
        safe,
        ctx({
          wallet: {
            spendableLovelace: need(safe),
            hasCollateral: true,
            address: MOCK_ADDRESS,
          },
        }),
      ),
    ).toEqual({ kind: "fillable" });
  });
  it("one lovelace short says exactly how much", () => {
    const f = fillability(
      safe,
      ctx({
        wallet: {
          spendableLovelace: need(safe) - 1n,
          hasCollateral: true,
          address: MOCK_ADDRESS,
        },
      }),
    );
    expect(f).toEqual({
      kind: "need-ada",
      shortLovelace: 1n,
      needLovelace: need(safe),
      haveLovelace: need(safe) - 1n,
    });
    expect(adaCeil(1n)).toBe(1n);
  });
  it.each<[string, Partial<BookContext>, string]>([
    ["no wallet", { wallet: null }, "no-wallet"],
    ["wrong network", { wrongNetwork: true }, "wrong-network"],
    ["paused (EC-13)", { paused: true }, "paused"],
    ["stale price (spec 4.3)", { priceFresh: false }, "price-stale"],
    [
      "about to expire",
      { now: (safe.expiresAt ?? 0) - SUBMIT_MARGIN_MS },
      "expiring",
    ],
    ["in flight", { pending: new Set([safe.id]) }, "pending"],
    [
      "no collateral UTxO",
      {
        wallet: {
          spendableLovelace: 10_000n * ADA,
          hasCollateral: false,
          address: MOCK_ADDRESS,
        },
      },
      "no-collateral",
    ],
  ])("%s", (_name, o, kind) => {
    expect(fillability(safe, ctx(o)).kind).toBe(kind);
  });
  it("a row without a quote counts as a stale price", () => {
    expect(fillability({ ...safe, quote: null }, ctx()).kind).toBe(
      "price-stale",
    );
  });
  it("one's own offer", () => {
    const own = {
      spendableLovelace: 10_000n * ADA,
      hasCollateral: true,
      address: MOCK_LENDER,
    };
    expect(safe.holders.lender).toBe(MOCK_LENDER);
    expect(fillability(safe, ctx({ wallet: own })).kind).toBe("own");
    expect(fillability(offerRow("lender-waiting"), ctx()).kind).toBe("own");
    expect(fillability(safe, ctx()).kind).toBe("fillable");
  });
  it("an ADA shortfall is always exact (property)", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 100_000n * ADA }), (have) => {
        const f = fillability(
          safe,
          ctx({
            wallet: {
              spendableLovelace: have,
              hasCollateral: true,
              address: MOCK_ADDRESS,
            },
          }),
        );
        if (have >= need(safe)) expect(f.kind).toBe("fillable");
        else
          expect(f).toMatchObject({
            kind: "need-ada",
            shortLovelace: need(safe) - have,
          });
      }),
      { seed: 42 },
    );
  });
});

describe("filters", () => {
  it("by term, ratio and end of term; 'any' passes everything", () => {
    expect(matches(safe, ANY)).toBe(true);
    expect(matches(safe, { ...ANY, termDays: 90 })).toBe(true);
    expect(matches(safe, { ...ANY, termDays: 30 })).toBe(false);
    expect(matches(safe, { ...ANY, ratioBps: 30_000 })).toBe(true);
    expect(matches(safe, { ...ANY, ratioBps: 25_000 })).toBe(false);
    expect(
      matches(offerRow("book-renewable"), { ...ANY, end: "renewable" }),
    ).toBe(true);
    expect(matches(safe, { ...ANY, end: "renewable" })).toBe(false);
  });
});

describe("buildBook", () => {
  it("shows only waiting offers, and counts what the filters hide", () => {
    const list = [...offers(), offerRow("lender-expired")];
    const b = buildBook(list, ctx(), {
      filter: { ...ANY, end: "renewable" },
      sort: "best",
      onlyFillable: false,
    });
    expect(b.rows.map((r) => r.offer.terms.end.kind)).toEqual(["renewable"]);
    expect(b.hidden).toBe(offers().length - 1);
  });
  it("Best for you: fillable, closest to the ask", () => {
    const b = buildBook(offers(), ctx(), {
      filter: { ...ANY, ask: 250n * ADA },
      sort: "best",
      onlyFillable: false,
    });
    expect(b.best?.offer.terms.principalAmount).toBe(250n * ADA);
    expect(b.rows[0]?.fill.kind).toBe("fillable");
  });
  it("no best without a wallet; 'only offers I can take' needs a wallet", () => {
    const b = buildBook(offers(), ctx({ wallet: null }), {
      filter: ANY,
      sort: "best",
      onlyFillable: true,
    });
    expect(b.best).toBeNull();
    expect(b.rows).toHaveLength(offers().length);
    expect(b.closestShortLovelace).toBeNull();
  });
  it("only offers I can take hides the rest", () => {
    const b = buildBook(offers(), ctx(), {
      filter: ANY,
      sort: "best",
      onlyFillable: true,
    });
    expect(b.rows.every((r) => r.fill.kind === "fillable")).toBe(true);
    expect(b.hidden).toBeGreaterThan(0);
  });
  it("with nothing fillable, the smallest shortfall", () => {
    const poor = ctx({
      wallet: {
        spendableLovelace: 100n * ADA,
        hasCollateral: true,
        address: MOCK_ADDRESS,
      },
    });
    const b = buildBook(offers(), poor, {
      filter: ANY,
      sort: "best",
      onlyFillable: false,
    });
    expect(b.best).toBeNull();
    const shorts = b.rows.flatMap((r) =>
      r.fill.kind === "need-ada" ? [r.fill.shortLovelace] : [],
    );
    expect(b.closestShortLovelace).toBe(
      shorts.reduce((m, s) => (s < m ? s : m)),
    );
  });
  it.each<[SortKey, (a: OfferRow, b: OfferRow) => boolean]>([
    ["biggest", (a, b) => a.terms.principalAmount >= b.terms.principalAmount],
    ["shortest", (a, b) => a.terms.termMs <= b.terms.termMs],
    ["longest", (a, b) => a.terms.termMs >= b.terms.termMs],
    [
      "safest",
      (a, b) =>
        (a.risk?.fallCoveredPct ?? 0) >= (b.risk?.fallCoveredPct ?? 0) ||
        a.terms.ratioBps >= b.terms.ratioBps,
    ],
  ])("sorts by %s", (sort, ordered) => {
    const rows = buildBook(offers(), ctx(), {
      filter: ANY,
      sort,
      onlyFillable: false,
    }).rows;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]?.offer;
      const b = rows[i]?.offer;
      if (a && b) expect(ordered(a, b)).toBe(true);
    }
    expect(SORT_LABELS[sort].length).toBeGreaterThan(3);
  });
  it("compareBest puts a fillable row before any other, whatever the ask (property)", () => {
    const rows = offers().map((offer) => ({
      offer,
      fill: fillability(offer, ctx()),
    }));
    fc.assert(
      fc.property(
        fc.option(fc.bigInt({ min: 0n, max: 10_000n * ADA }), { nil: null }),
        (ask) => {
          const sorted = [...rows].sort(compareBest(ask));
          const firstOther = sorted.findIndex(
            (r) => r.fill.kind !== "fillable",
          );
          if (firstOther >= 0)
            expect(
              sorted.slice(firstOther).every((r) => r.fill.kind !== "fillable"),
            ).toBe(true);
        },
      ),
      { seed: 42 },
    );
  });
});

describe("maxBorrow (the wallet card's Max borrow)", () => {
  // 1 ADA = 0.45 tUSDC (6 decimals): num / den = 450_000 / 1.
  const price = { num: 450_000n, den: 1n };
  const floor = 5n * ADA;

  it("4,210 ADA at 250% and 0.45: the collateral fits after the network costs", () => {
    const p = maxBorrow(4210n * ADA, 25_000, floor, price);
    // (4,210 − 2) × 0.45 / 2.5 = 757.44 tUSDC
    expect(p).toBe(757_440_000n);
    expect(
      collateralFor(p, 25_000, floor, price) + NETWORK_COSTS_LOVELACE,
    ).toBeLessThanOrEqual(4210n * ADA);
  });

  it("fails: below the collateral floor plus the network costs, nothing", () => {
    expect(
      maxBorrow(floor + NETWORK_COSTS_LOVELACE - 1n, 25_000, floor, price),
    ).toBe(0n);
    expect(maxBorrow(0n, 25_000, floor, price)).toBe(0n);
  });

  it("fails: a zero price or ratio gives nothing, never a throw", () => {
    expect(maxBorrow(100n * ADA, 25_000, floor, { num: 0n, den: 1n })).toBe(0n);
    expect(maxBorrow(100n * ADA, 0, floor, price)).toBe(0n);
  });

  it("property: the max fits, and one unit more does not (above the floor)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000_000n * ADA }),
        fc.constantFrom(25_000, 30_000, 40_000),
        fc.bigInt({ min: 1n, max: 5_000_000n }),
        fc.bigInt({ min: 1n, max: 1_000n }),
        (spendable, ratio, num, den) => {
          const pr = { num, den };
          const p = maxBorrow(spendable, ratio, floor, pr);
          const usable = spendable - NETWORK_COSTS_LOVELACE;
          if (p === 0n) return;
          expect(collateralFor(p, ratio, floor, pr)).toBeLessThanOrEqual(
            usable,
          );
          expect(collateralFor(p + 1n, ratio, floor, pr)).toBeGreaterThan(
            usable,
          );
        },
      ),
    );
  });
});
