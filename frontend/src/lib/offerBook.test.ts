import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { OfferView } from "./api/schemas";
import {
  adaCeil,
  buildBook,
  compareBest,
  fillability,
  NETWORK_COSTS_LOVELACE,
  type BookContext,
  type BookRow,
  type SortKey,
} from "./offerBook";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const ME = "addr_test1me";

function offer(o: Partial<OfferView> = {}): OfferView {
  return {
    name: "n",
    utxo: { txHash: "t", outputIndex: 0 },
    lender: { address: "addr_test1lender", stake: { type: "key", hash: "l" } },
    principal: { policyId: "p", assetName: "a" },
    principalAmount: 500_000_000n,
    repayAmount: 500_000_000n,
    collateralLovelace: 3_571_000_000n,
    durationMs: 91 * DAY,
    expiresAt: NOW + 3 * DAY,
    loanSizePct: 40,
    lenderAprPct: 5.2,
    ...o,
  };
}

const ctx = (o: Partial<BookContext> = {}): BookContext => ({
  now: NOW,
  maxValidityMs: 600_000,
  paused: false,
  wallet: {
    address: ME,
    spendableLovelace: 4_120_000_000n,
    hasCollateral: true,
  },
  wrongNetwork: false,
  pending: new Set(),
  ...o,
});

describe("fillability (UX_SPEC.md section 5)", () => {
  it("a funded wallet can fill an open offer", () => {
    expect(fillability(offer(), ctx()).kind).toBe("fillable");
  });

  it("balance = collateral + 1 ADA says 'need 1 more ADA', with the numbers", () => {
    const f = fillability(
      offer(),
      ctx({
        wallet: {
          address: ME,
          spendableLovelace: 3_572_000_000n,
          hasCollateral: true,
        },
      }),
    );
    expect(f).toEqual({
      kind: "need-ada",
      shortLovelace: 1_000_000n,
      needLovelace: 3_571_000_000n + NETWORK_COSTS_LOVELACE,
      haveLovelace: 3_572_000_000n,
    });
  });

  it("exactly collateral + network costs is enough", () => {
    const have = 3_571_000_000n + NETWORK_COSTS_LOVELACE;
    expect(
      fillability(
        offer(),
        ctx({
          wallet: { address: ME, spendableLovelace: have, hasCollateral: true },
        }),
      ).kind,
    ).toBe("fillable");
  });

  it("flags a missing collateral UTxO", () => {
    expect(
      fillability(
        offer(),
        ctx({
          wallet: {
            address: ME,
            spendableLovelace: 9_000_000_000n,
            hasCollateral: false,
          },
        }),
      ).kind,
    ).toBe("no-collateral");
  });

  it.each<[string, Partial<BookContext>, Partial<OfferView>, string]>([
    ["no wallet", { wallet: null }, {}, "no-wallet"],
    ["wrong network", { wrongNetwork: true }, {}, "wrong-network"],
    ["paused", { paused: true }, {}, "paused"],
    ["expired", {}, { expiresAt: NOW - 1 }, "expired"],
    ["status says closed (LC-09)", {}, { status: "accepted" }, "expired"],
    [
      "expires inside the accept validity range",
      {},
      { expiresAt: NOW + 600_000 },
      "expiring",
    ],
    ["never indexed", {}, { expiresAt: null }, "expiring"],
    [
      "own offer",
      {},
      { lender: { address: ME, stake: { type: "key", hash: "x" } } },
      "own",
    ],
    ["being filled", { pending: new Set(["n"]) }, {}, "pending"],
  ])("%s", (_, c, o, kind) => {
    expect(fillability(offer(o), ctx(c)).kind).toBe(kind);
  });

  it("the first reason wins: no wallet beats everything (property)", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (paused, wrongNetwork) => {
        expect(
          fillability(
            offer({ expiresAt: NOW - 1 }),
            ctx({ wallet: null, paused, wrongNetwork }),
          ).kind,
        ).toBe("no-wallet");
      }),
    );
  });

  it("more ADA never makes an offer unfillable (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        (a, b, collateral) => {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          const at = (s: bigint) =>
            fillability(
              offer({ collateralLovelace: collateral }),
              ctx({
                wallet: {
                  address: ME,
                  spendableLovelace: s,
                  hasCollateral: true,
                },
              }),
            ).kind === "fillable";
          expect(!at(lo) || at(hi)).toBe(true);
          // and the shortfall is exact
          const f = fillability(
            offer({ collateralLovelace: collateral }),
            ctx({
              wallet: {
                address: ME,
                spendableLovelace: lo,
                hasCollateral: true,
              },
            }),
          );
          if (f.kind === "need-ada")
            expect(lo + f.shortLovelace).toBe(
              collateral + NETWORK_COSTS_LOVELACE,
            );
        },
      ),
    );
  });
});

describe("adaCeil", () => {
  it("rounds a shortfall up to whole ADA", () => {
    expect(adaCeil(1n)).toBe(1n);
    expect(adaCeil(1_000_000n)).toBe(1n);
    expect(adaCeil(1_000_001n)).toBe(2n);
  });
});

const offerArb = fc.record({
  name: fc.string({ minLength: 1, maxLength: 8 }),
  principal: fc.integer({ min: 1, max: 5000 }),
  extra: fc.integer({ min: 0, max: 50 }),
  ada: fc.integer({ min: 10, max: 20_000 }),
  days: fc.constantFrom(30, 91, 182, 365, 45),
  size: fc.integer({ min: 20, max: 60 }),
  own: fc.boolean(),
  expired: fc.boolean(),
});

type OfferSeed = typeof offerArb extends fc.Arbitrary<infer T> ? T : never;

const toOffers = (seeds: OfferSeed[]) => {
  const seen = new Set<string>();
  return seeds.flatMap((s, i) => {
    const name = `${s.name}-${String(i)}`;
    if (seen.has(name)) return [];
    seen.add(name);
    const p = BigInt(s.principal) * 1_000_000n;
    return [
      offer({
        name,
        principalAmount: p,
        repayAmount: p + (p * BigInt(s.extra)) / 1000n,
        collateralLovelace: BigInt(s.ada) * 1_000_000n,
        durationMs: s.days * DAY,
        loanSizePct: s.size,
        expiresAt: s.expired ? NOW - 1 : NOW + DAY,
        lender: {
          address: s.own ? ME : "addr_test1other",
          stake: { type: "key", hash: "x" },
        },
      }),
    ];
  });
};

const askArb = fc.record({
  principal: fc.option(
    fc.integer({ min: 1, max: 5000 }).map((n) => BigInt(n) * 1_000_000n),
    { nil: null },
  ),
  termMs: fc.option(
    fc.constantFrom(30, 91, 182, 365).map((d) => d * DAY),
    { nil: null },
  ),
});

describe("the book (model-based filter and sort)", () => {
  it("ranks every offer and never hides by term; the filter hides exactly the unfillable (property)", () => {
    fc.assert(
      fc.property(
        fc.array(offerArb, { maxLength: 25 }),
        askArb,
        fc.constantFrom<SortKey>("best", "biggest", "shortest", "longest"),
        fc.boolean(),
        fc.bigInt({ min: 0n, max: 30_000_000_000n }),
        (seeds, ask, sort, only, spendable) => {
          const offers = toOffers(seeds);
          const c = ctx({
            wallet: {
              address: ME,
              spendableLovelace: spendable,
              hasCollateral: true,
            },
          });
          const book = buildBook(offers, c, { ask, sort, onlyFillable: only });
          // Model: expired offers of others drop out; own expired offers stay so they can be cancelled.
          const visible = offers.filter(
            (o) => (o.expiresAt ?? 0) > NOW || o.lender.address === ME,
          );
          const fillable = visible.filter(
            (o) => fillability(o, c).kind === "fillable",
          );
          expect(book.rows.length + book.hidden).toBe(visible.length);
          expect(new Set(book.rows.map((r) => r.offer.name))).toEqual(
            new Set((only ? fillable : visible).map((o) => o.name)),
          );
          expect(
            book.rows.every((r) => !only || r.fill.kind === "fillable"),
          ).toBe(true);
          // Different term is a tag, never a filter.
          for (const r of book.rows)
            expect(r.differentTerm).toBe(
              ask.termMs !== null && r.offer.durationMs !== ask.termMs,
            );
          // The promoted row is the best fillable one, or none when nothing is fillable.
          expect(book.best === null).toBe(fillable.length === 0);
          if (book.best) expect(book.best.fill.kind).toBe("fillable");
          // Sorted by the chosen key.
          for (let i = 1; i < book.rows.length; i++) {
            const a = book.rows[i - 1]?.offer;
            const b = book.rows[i]?.offer;
            if (!a || !b) throw new Error("row missing");
            if (sort === "biggest")
              expect(a.principalAmount >= b.principalAmount).toBe(true);
            if (sort === "shortest")
              expect(a.durationMs <= b.durationMs).toBe(true);
            if (sort === "longest")
              expect(a.durationMs >= b.durationMs).toBe(true);
          }
        },
      ),
    );
  });

  it("best for you puts every fillable row before every unfillable one (property)", () => {
    fc.assert(
      fc.property(
        fc.array(offerArb, { maxLength: 20 }),
        askArb,
        (seeds, ask) => {
          const book = buildBook(
            toOffers(seeds),
            ctx({
              wallet: {
                address: ME,
                spendableLovelace: 5_000_000_000n,
                hasCollateral: true,
              },
            }),
            {
              ask,
              sort: "best",
              onlyFillable: false,
            },
          );
          const kinds = book.rows.map((r) => r.fill.kind === "fillable");
          const firstUnfillable = kinds.indexOf(false);
          expect(
            firstUnfillable === -1 ||
              kinds.slice(firstUnfillable).every((k) => !k),
          ).toBe(true);
        },
      ),
    );
  });

  it("best for you: closest term, then closest amount, then lowest extra, then lowest loan size", () => {
    const row = (o: Partial<OfferView>): BookRow => ({
      offer: offer(o),
      fill: { kind: "fillable" },
      differentTerm: false,
    });
    const cmp = compareBest({ principal: 500_000_000n, termMs: 91 * DAY });
    expect(
      cmp(row({ durationMs: 91 * DAY }), row({ durationMs: 182 * DAY })),
    ).toBeLessThan(0);
    expect(
      cmp(
        row({ principalAmount: 490_000_000n }),
        row({ principalAmount: 800_000_000n }),
      ),
    ).toBeLessThan(0);
    expect(
      cmp(
        row({ repayAmount: 500_000_000n }),
        row({ repayAmount: 502_500_000n }),
      ),
    ).toBeLessThan(0);
    expect(
      cmp(row({ loanSizePct: 30 }), row({ loanSizePct: 40 })),
    ).toBeLessThan(0);
  });

  it("with nothing fillable, names the closest shortfall", () => {
    const book = buildBook(
      [
        offer({ name: "a", collateralLovelace: 5_000_000_000n }),
        offer({ name: "b", collateralLovelace: 4_000_000_000n }),
      ],
      ctx({
        wallet: {
          address: ME,
          spendableLovelace: 3_590_000_000n,
          hasCollateral: true,
        },
      }),
      {
        ask: { principal: null, termMs: null },
        sort: "best",
        onlyFillable: true,
      },
    );
    expect(book.rows).toHaveLength(0);
    expect(book.hidden).toBe(2);
    expect(book.closestShortLovelace).toBe(412_000_000n);
  });

  it("the filter means nothing without a wallet: everything shows", () => {
    const book = buildBook([offer()], ctx({ wallet: null }), {
      ask: { principal: null, termMs: null },
      sort: "best",
      onlyFillable: true,
    });
    expect(book.rows).toHaveLength(1);
    expect(book.hidden).toBe(0);
    expect(book.closestShortLovelace).toBeNull();
  });
});
