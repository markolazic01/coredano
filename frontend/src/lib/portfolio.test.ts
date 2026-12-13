// Portfolio (spec/v1.md 7).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { portfolioItems } from "../test/views";
import { actionsFor } from "./position";
import { MOCK_ADDRESS, MOCK_BORROWER, MOCK_NOW } from "./api/mocks/fixtures";
import { fixtureId, type FixtureKey } from "./api/mocks/ids";
import type { PortfolioItem } from "./api/schemas";
import {
  cardOf,
  cardsOf,
  faceOf,
  groupOf,
  lenderRewards,
  matches,
  needLine,
  needAction,
  needsYou,
  nextRepayment,
  sortCards,
  totalsOf,
  type Group,
  withoutSent,
} from "./portfolio";
import type { Tracked, TrackStatus } from "./tx/machine";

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

describe("needs you, groups, sort (spec 7, Portfolio; frame Portfolio)", () => {
  const cards = cardsOf(items, c);
  it("needs you: what the holder must do now", () => {
    expect(keys(needsYou(cards, c))).toEqual([
      "borrower:borrower-grace",
      "borrower:borrower-window",
      "lender:lender-claimable",
      "lender:lender-collateral",
      "lender:lender-expired",
      "lender:lender-proceeds",
    ]);
  });
  it("needs you is soonest first", () => {
    const at = needsYou(cards, c).map(
      (x) => x.status.next?.at ?? Number.MAX_SAFE_INTEGER,
    );
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("groups: active, offers, ended; every card in exactly one", () => {
    const by = (g: Group) => keys(cards.filter((x) => groupOf(x) === g));
    expect(by("offer")).toEqual([
      "lender:lender-expired",
      "lender:lender-reposted",
      "lender:lender-waiting",
    ]);
    expect(by("ended")).toEqual([
      "borrower:borrower-defaulted",
      "lender:lender-collateral",
      "lender:lender-paid-out",
      "lender:lender-proceeds",
    ]);
    expect(by("active")).toHaveLength(items.length - 7);
    for (const f of ["active", "offer", "ended"] as const)
      expect(cards.filter((x) => matches(x, f)).length).toBe(
        cards.filter((x) => groupOf(x) === f).length,
      );
    expect(cards.filter((x) => matches(x, "all"))).toHaveLength(items.length);
  });
  it("most urgent: needs you first, then live loans, offers, ended", () => {
    const sorted = sortCards(cards, "urgent");
    const rank = sorted.map((x) =>
      x.status.urgent ? 0 : { active: 1, offer: 2, ended: 3 }[groupOf(x)],
    );
    expect([...rank].sort((a, b) => a - b)).toEqual(rank);
  });
  it("largest: by principal, largest first; newest: latest start first", () => {
    const large = sortCards(cards, "large").map(
      (x) => x.item.position.terms.principalAmount,
    );
    expect([...large].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))).toEqual(
      large,
    );
    const start = sortCards(cards, "new").map(
      (x) => x.item.position.openedAt ?? x.item.position.updatedAt,
    );
    expect([...start].sort((a, b) => b - a)).toEqual(start);
  });
  it("a borrower card moves to needs you when its window opens (clock, not refetch)", () => {
    const soon = items.find((i) => i.positionId === fixtureId("borrower-soon"));
    const opens = soon?.position.repayFrom ?? 0;
    const later = cardsOf(items, { ...c, now: opens });
    expect(keys(needsYou(later, { ...c, now: opens }))).toContain(
      "borrower:borrower-soon",
    );
  });
});

describe("a card's face (frame Portfolio)", () => {
  const face = (k: FixtureKey, side: "lender" | "borrower") => {
    const item = items.find(
      (i) => i.positionId === fixtureId(k) && i.side === side,
    );
    if (!item) throw new Error(k);
    return faceOf(cardOf(item, c), c);
  };
  it("an active lender loan: lent, rewards so far in accent, the ribbon flows", () => {
    const f = face("lender-lent", "lender");
    expect(f).toMatchObject({
      role: "Lender side",
      big: "620",
      unit: "tUSDC lent",
      chip: { word: "Active", tone: "active" },
      flow: true,
    });
    expect(f.ref).toMatch(/^Loan #[0-9A-F]{4}$/);
    expect(f.rows[0]).toEqual({
      label: "Rewards so far",
      value: "4.1 ADA",
      tone: "accent",
    });
  });
  it("a claimable loan: the ADA to claim, in the claim tone", () => {
    const f = face("lender-claimable", "lender");
    expect(f).toMatchObject({
      big: "3,000",
      unit: "ADA to claim",
      chip: { word: "Claimable", tone: "claim" },
      flow: false,
    });
  });
  it("an offer: on offer, its terms, no flow", () => {
    const f = face("lender-waiting", "lender");
    expect(f.unit).toBe("tUSDC on offer");
    expect(f.ref).toMatch(/^Offer #/);
    expect(f.rows[0]?.label).toBe("Terms");
    expect(f.flow).toBe(false);
  });
  it("a borrower in the window: to repay, ADA locked, due; the repay tone", () => {
    const f = face("borrower-window", "borrower");
    expect(f).toMatchObject({
      role: "Borrower side",
      big: "620",
      unit: "tUSDC to repay",
      chip: { word: "Repay open", tone: "repay" },
      flow: false,
    });
    expect(f.rows.map((r) => r.label)).toEqual(["ADA locked", "Due"]);
  });
  it("an orphaned borrower token: kept, the ADA taken", () => {
    const f = face("borrower-defaulted", "borrower");
    expect(f.chip).toEqual({ word: "Defaulted", tone: "ended" });
    expect(f.rows).toEqual([{ label: "ADA", value: "Taken by the lender" }]);
  });
  it("collect after the end: the amount waiting, the claim tone", () => {
    expect(face("lender-proceeds", "lender")).toMatchObject({
      unit: "tUSDC to collect",
      chip: { word: "Repaid", tone: "claim" },
    });
    expect(face("lender-collateral", "lender")).toMatchObject({
      unit: "ADA to collect",
      chip: { word: "Defaulted", tone: "claim" },
    });
  });
  it("needLine: the next date, else the first fact", () => {
    const item = items.find(
      (i) => i.positionId === fixtureId("borrower-window"),
    );
    if (!item) throw new Error("fixture");
    expect(needLine(cardOf(item, c), c)).toBe("Due 14 Dec 2026");
    const claim = items.find(
      (i) => i.positionId === fixtureId("lender-claimable"),
    );
    if (!claim) throw new Error("fixture");
    expect(needLine(cardOf(claim, c), c)).toMatch(/^Not repaid by /);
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
  it("totals: principal lent and borrowed in live loans, each position once", () => {
    const live = (side: "lender" | "borrower") =>
      items
        .filter(
          (i) =>
            i.side === side &&
            i.position.state === "active" &&
            (side === "lender" || i.current),
        )
        .reduce((t, i) => t + i.position.terms.principalAmount, 0n);
    const t = totalsOf([...items, ...items], MOCK_NOW);
    expect(t.lent).toBe(live("lender"));
    expect(t.borrowed).toBe(live("borrower"));
    expect(t.lent).toBeGreaterThan(0n);
    expect(t.rewards).toBe(lenderRewards(items));
    expect(t.next).toBe(nextRepayment(items, MOCK_NOW));
    expect(totalsOf([], MOCK_NOW)).toEqual({
      lent: 0n,
      borrowed: 0n,
      rewards: 0n,
      next: null,
    });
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

describe("Needs you: every card links to a button that is enabled on the position page", () => {
  it("SM-R02 at any instant, a Needs-you card's action is one the holder can send now", () => {
    const all = [
      ...portfolioItems([MOCK_ADDRESS]),
      ...portfolioItems([MOCK_BORROWER]),
    ];
    const marks = all.flatMap((i) =>
      [
        i.position.expiresAt,
        i.position.repayFrom,
        i.position.due,
        i.position.claimFrom,
      ].flatMap((t) =>
        t === null
          ? []
          : [-61_000, -60_001, -60_000, -59_999, -1, 0, 1].map((d) => t + d),
      ),
    );
    fc.assert(
      fc.property(
        fc.constantFrom(...all),
        fc.oneof(
          fc.constantFrom(...marks),
          fc.integer({ min: MOCK_NOW - 400 * DAY, max: MOCK_NOW + 400 * DAY }),
        ),
        (item, now) => {
          const ctx = { ...c, now };
          const card = cardOf(item, ctx);
          for (const n of needsYou([card], ctx)) {
            const id = needAction(n, ctx);
            expect(id, `${n.item.side} ${n.phase}`).not.toBeNull();
            const v = n.item.position;
            const acts = actionsFor(
              v,
              {
                lender: n.item.side === "lender",
                borrower: n.item.side === "borrower" && n.item.current,
                oldBorrower: false,
              },
              { now, dayMs: DAY },
            );
            const shown = [...acts.lender, ...acts.borrower, ...acts.anyone];
            expect(shown.find((a) => a.id === id)?.enabled).toBe(true);
          }
        },
      ),
      { numRuns: 2_000 },
    );
  });
});

describe("withoutSent (TX-7)", () => {
  const items = portfolioItems([MOCK_ADDRESS]);
  const sent = (unit: string, o: Partial<Tracked> = {}): Tracked => ({
    txHash: "e".repeat(64),
    kind: "transfer",
    name: null,
    unit,
    from: MOCK_ADDRESS,
    title: "",
    doneText: "",
    submittedAt: 0,
    deadline: 1,
    status: "confirming",
    dismissed: false,
    ...o,
  });

  it("TX-7 drops exactly the units of live transfers from this address, for any subset sent", () => {
    fc.assert(
      fc.property(
        fc.subarray(items.map((i) => i.unit)),
        fc.constantFrom<TrackStatus>("confirming", "slow"),
        (units, status) => {
          const left = withoutSent(
            items,
            units.map((u) => sent(u, { status })),
            MOCK_ADDRESS,
          );
          expect(left.map((i) => i.unit)).toEqual(
            items.map((i) => i.unit).filter((u) => !units.includes(u)),
          );
        },
      ),
    );
  });

  it.each<[string, Partial<Tracked>]>([
    ["a dropped transfer", { status: "dropped" }],
    ["an indexed transfer (the backend speaks)", { status: "done" }],
    ["an unknown submit outcome", { status: "unknown" }],
    ["a transfer from another address", { from: MOCK_BORROWER }],
    ["another kind of transaction", { kind: "repay" }],
  ])("TX-7 keeps every item for %s", (_label, o) => {
    const first = items[0];
    if (first === undefined) throw new Error("no items");
    expect(withoutSent(items, [sent(first.unit, o)], MOCK_ADDRESS)).toEqual(
      items,
    );
  });
});
