import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loansFixture, offersFixture } from "./api/mocks/fixtures";
import { loanViewSchema, offerViewSchema, type LoanView } from "./api/schemas";
import {
  HISTORY_LIMIT,
  loanPhase,
  nextWindow,
  portfolioSections,
  REPAY_MARGIN_MS,
  timelinePos,
} from "./portfolio";

const base = loanViewSchema.parse(loansFixture.asBorrower[0]);
const loan = (o: Partial<LoanView> = {}): LoanView => ({ ...base, ...o });
const R = base.repayFrom;
const D = base.defaultFrom;

describe("loan phase from the clock (LOAN-1)", () => {
  it.each([
    [R - 1, "before-window"],
    [R, "window-open"],
    [D - REPAY_MARGIN_MS - 1, "window-open"],
    [D - REPAY_MARGIN_MS, "closing"],
    [D - 1, "closing"],
    [D, "claimable"],
  ] as const)("at %s it is %s", (now, phase) => {
    expect(loanPhase(loan({ status: "active" }), now)).toBe(phase);
  });

  it("a backend 'repaid' or 'defaulted' is final whatever the clock", () => {
    expect(loanPhase(loan({ status: "repaid" }), D + 1)).toBe("repaid");
    expect(loanPhase(loan({ status: "defaulted" }), 0)).toBe("defaulted");
  });

  it("phases only move forward as time passes (property)", () => {
    const order = ["before-window", "window-open", "closing", "claimable"];
    fc.assert(
      fc.property(
        fc.integer({ min: R - 1e9, max: D + 1e9 }),
        fc.integer({ min: 0, max: 1e9 }),
        (t, dt) => {
          const a = order.indexOf(loanPhase(loan(), t));
          const b = order.indexOf(loanPhase(loan(), t + dt));
          expect(b).toBeGreaterThanOrEqual(a);
        },
      ),
    );
  });
});

describe("portfolio sections", () => {
  const mine = offerViewSchema.parse(offersFixture[4]);
  it("puts an open window and a claimable loan in Needs action", () => {
    const s = portfolioSections(
      {
        asBorrower: [loan({ name: "b1" }), loan({ name: "b2" })],
        asLender: [
          loan({ name: "l1" }),
          loan({ name: "l2", status: "repaid" }),
        ],
        offers: [mine],
      },
      R + 1,
    );
    expect(s.needsAction.map((c) => c.kind)).toEqual(["borrow", "borrow"]);
    expect(s.lending.map((c) => c.kind)).toEqual(["lend", "offer"]);
    expect(s.history.map((c) => c.kind)).toEqual(["lend"]);
  });

  it("an expired own offer needs action (withdraw); a claimable lend too", () => {
    const s = portfolioSections(
      {
        asBorrower: [],
        asLender: [loan({ name: "l" })],
        offers: [{ ...mine, expiresAt: 1 }],
      },
      D + 1,
    );
    expect(s.needsAction.map((c) => c.kind)).toEqual(["lend", "offer"]);
  });

  it("keeps only the last 20 in history", () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      loan({ name: String(i), status: "repaid", defaultFrom: i }),
    );
    const s = portfolioSections(
      { asBorrower: many, asLender: [], offers: [] },
      0,
    );
    expect(s.history).toHaveLength(HISTORY_LIMIT);
    expect(s.history[0]?.kind === "borrow" && s.history[0].loan.name).toBe(
      "24",
    );
  });

  it("the next window is the earliest one not yet open", () => {
    expect(
      nextWindow([loan({ repayFrom: 50 }), loan({ repayFrom: 20 })], 10),
    ).toBe(20);
    expect(nextWindow([loan({ repayFrom: 5 })], 10)).toBeNull();
  });

  it("timeline positions stay within the bar", () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e12, max: 4e12 }), (now) => {
        const t = timelinePos(loan(), now);
        expect(t.today).toBeGreaterThanOrEqual(0);
        expect(t.today).toBeLessThanOrEqual(1);
        expect(t.window).toBeGreaterThanOrEqual(0);
        expect(t.window).toBeLessThanOrEqual(1);
      }),
    );
    expect(timelinePos(loan({ openedAt: null }), R).today).toBeGreaterThan(0);
  });

  it("the timeline starts at the opening date, or a term before the window without one", () => {
    const l = loan();
    expect(timelinePos(l, R).start).toBe(l.openedAt);
    const bare = loan({ openedAt: null });
    expect(timelinePos(bare, R).start).toBe(
      bare.repayFrom - (bare.defaultFrom - bare.repayFrom),
    );
  });
});
