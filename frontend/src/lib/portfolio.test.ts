// Portfolio (spec/v1.md 7): one card per token held, both sides, grouped by
// what the holder should do.
import { describe, expect, it } from "vitest";
import { portfolioItems } from "../test/views";
import { MOCK_ADDRESS, MOCK_BORROWER, MOCK_NOW } from "./api/mocks/fixtures";
import { fixtureId, type FixtureKey } from "./api/mocks/ids";
import type { PortfolioItem } from "./api/schemas";
import {
  cardOf,
  lenderRewards,
  nextRepayment,
  portfolioSections,
} from "./portfolio";

const DAY = 86_400_000;
const c = { now: MOCK_NOW, dayMs: DAY, ticker: "tUSDC", decimals: 6 };
const items = portfolioItems();
const keyOf = new Map<string, FixtureKey>();
for (const k of [
  "lender-waiting",
  "lender-expired",
  "lender-reposted",
  "lender-running",
  "lender-lent",
  "lender-grace",
  "lender-claimable",
  "lender-proceeds",
  "lender-collateral",
  "lender-paid-out",
  "borrower-window",
  "borrower-soon",
  "borrower-lent",
  "borrower-grace",
  "borrower-claimable",
  "borrower-running",
  "borrower-noticed",
  "borrower-defaulted",
] as const)
  keyOf.set(fixtureId(k), k);
const keys = (cards: { item: PortfolioItem }[]) =>
  cards
    .map((x) => `${x.item.side}:${keyOf.get(x.item.positionId) ?? "?"}`)
    .sort();

describe("one card per token held", () => {
  it("the Mock wallet holds 10 lender and 8 borrower tokens; closed positions have none", () => {
    expect(items.filter((i) => i.side === "lender")).toHaveLength(10);
    expect(items.filter((i) => i.side === "borrower")).toHaveLength(8);
    expect(items.some((i) => i.position.state === "closed")).toBe(false);
  });
  it("an orphaned borrower token after a default is not current", () => {
    const orphan = items.find(
      (i) => i.positionId === fixtureId("borrower-defaulted"),
    );
    expect(orphan).toMatchObject({ side: "borrower", current: false });
  });
  it("another wallet sees only its own tokens", () => {
    const theirs = portfolioItems([MOCK_BORROWER]);
    expect(theirs.every((i) => i.heldBy === MOCK_BORROWER)).toBe(true);
    expect(portfolioItems(["addr_test1nobody"])).toEqual([]);
  });
});

describe("sections (spec 7, Portfolio)", () => {
  const s = portfolioSections(items, c);
  it("needs action: what the holder must do now", () => {
    expect(keys(s.needsAction)).toEqual([
      "borrower:borrower-grace",
      "borrower:borrower-window",
      "lender:lender-claimable",
      "lender:lender-collateral",
      "lender:lender-expired",
      "lender:lender-proceeds",
    ]);
  });
  it("borrowing, lending, waiting offers and settled", () => {
    expect(keys(s.borrowing)).toEqual([
      "borrower:borrower-claimable",
      "borrower:borrower-lent",
      "borrower:borrower-noticed",
      "borrower:borrower-running",
      "borrower:borrower-soon",
    ]);
    expect(keys(s.lending)).toEqual([
      "lender:lender-grace",
      "lender:lender-lent",
      "lender:lender-running",
    ]);
    expect(keys(s.waiting)).toEqual([
      "lender:lender-reposted",
      "lender:lender-waiting",
    ]);
    expect(keys(s.done)).toEqual([
      "borrower:borrower-defaulted",
      "lender:lender-paid-out",
    ]);
  });
  it("every card lands in exactly one section", () => {
    const all = [
      s.needsAction,
      s.borrowing,
      s.lending,
      s.waiting,
      s.done,
    ].flat();
    expect(all).toHaveLength(items.length);
  });
  it("sorted by the next date that matters", () => {
    const at = s.borrowing.map(
      (x) => x.status.next?.at ?? Number.MAX_SAFE_INTEGER,
    );
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("a borrower card moves to needs action when its window opens (clock, not refetch)", () => {
    const soon = items.find((i) => i.positionId === fixtureId("borrower-soon"));
    const opens = soon?.position.repayFrom ?? 0;
    const later = portfolioSections(items, { ...c, now: opens });
    expect(keys(later.needsAction)).toContain("borrower:borrower-soon");
  });
});

describe("cards and totals", () => {
  it("cardOf formats with the token and ADA", () => {
    const item = items.find(
      (i) => i.positionId === fixtureId("lender-lent") && i.side === "lender",
    );
    expect(item && cardOf(item, c).status.headline).toBe("Lent 620 tUSDC");
    expect(item && cardOf(item, c).status.rows).toContainEqual({
      label: "Locked",
      value: "3,000 ADA",
    });
  });
  it("the next repayment across live borrower loans, none when there is none", () => {
    const next = nextRepayment(items, MOCK_NOW);
    const soon = items.find((i) => i.positionId === fixtureId("borrower-soon"));
    expect(next).toBe(soon?.position.repayFrom);
    expect(
      nextRepayment(
        items.filter((i) => i.side === "lender"),
        MOCK_NOW,
      ),
    ).toBeNull();
  });
  it("rewards so far count each lender position once", () => {
    const lender = items.filter((i) => i.side === "lender");
    const total = lender.reduce(
      (t, i) => t + i.position.stake.earnedLovelace,
      0n,
    );
    expect(lenderRewards(items)).toBe(total);
    expect(lenderRewards([...lender, ...lender])).toBe(total);
    expect(lenderRewards(items.filter((i) => i.side === "borrower"))).toBe(0n);
  });
  it("uses the Mock wallet address", () => {
    expect(
      items
        .filter((i) => i.side === "lender")
        .every((i) => i.heldBy === MOCK_ADDRESS),
    ).toBe(true);
  });
});
