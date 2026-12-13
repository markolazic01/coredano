// The whole position matrix, generated: every fixture shape × payout options × stake × viewer
// holdings × paused × own offer × an instant on or around each phase boundary. The app's buttons
// are compared with a model of what the chain and the SDK builders accept (spec/v1.md 4.1, 4.2;
// off-chain tx/position.ts guards, with the SDK's submit margin), and every card must have words.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { offerRow, view } from "../test/views";
import { fillability } from "./offerBook";
import { MOCK_ADDRESS } from "./api/mocks/fixtures";
import { FIXTURE_KEYS } from "./api/mocks/ids";
import type { ActionId, PositionView } from "./api/schemas";
import {
  ACTION_LABEL,
  NOBODY,
  actionsFor,
  chipOf,
  noticesOf,
  phaseAt,
  statusOf,
  SUBMIT_MARGIN_MS,
  type Side,
} from "./position";

const DAY = 86_400_000;
const M = SUBMIT_MARGIN_MS;
/** A slot: the SDK rounds bounds inward to slot starts. */
const SLOT = 1_000;
const OTHER = "addr_test1qother";

type Who = "lender" | "borrower" | "anyone";

/**
 * Spec 4.1 / 4.2 and the SDK builders' refusals: may `who` send `id` at `now`?
 * Pool and vote are SDK-only (the app shows neither) and are left out.
 */
function chainAccepts(
  v: PositionView,
  who: Who,
  id: ActionId,
  now: number,
  paused: boolean,
): boolean {
  if (v.state === "closed") return false;
  const lender = who === "lender";
  const borrower = who === "borrower";
  const dated =
    v.state === "active" && v.repayFrom !== null && v.claimFrom !== null;
  switch (id) {
    case "take":
      // SDK takeRange: the upper bound, `expires_at` rounded down to a slot start, leaves the
      // margin (`validTo - now >= margin`); Settings not paused (SM-G05).
      return v.state === "offer" && !paused && v.expiresAt !== null
        ? Math.floor(v.expiresAt / SLOT) * SLOT - now >= M
        : v.state === "offer" && !paused;
    case "repay":
      // Borrower token, inside [due - window, due + grace), leaving the submit margin.
      return (
        borrower &&
        dated &&
        now >= (v.repayFrom ?? 0) &&
        (v.claimFrom ?? 0) - now >= M
      );
    case "claim":
      return (
        dated &&
        now >= (v.claimFrom ?? 0) &&
        (lender || v.terms.proceedsTo !== null)
      );
    case "giveNotice":
      return (
        (lender || borrower) &&
        v.state === "active" &&
        v.terms.end.kind === "renewable" &&
        v.due === null
      );
    case "setPayouts":
      // SM-P04: a dated Active needs an upper bound at or before `due - repay_window`.
      return (
        lender &&
        (!dated || Math.floor((v.repayFrom ?? 0) / SLOT) * SLOT - now >= M)
      );
    case "close":
      return lender && (v.state === "offer" || v.state === "ended");
    case "withdraw":
      return (
        (v.terms.rewardsTo === null ? lender : true) &&
        v.stake.registered &&
        v.stake.withdrawableLovelace > 0n
      );
    case "transfer":
      return lender || (borrower && v.state === "active");
    case "changePool":
    case "changeVote":
      return false;
  }
}

/** The instants where something changes, and around them by 1 ms, a slot and the margin. */
function boundaries(v: PositionView): number[] {
  const marks = [
    v.expiresAt,
    v.repayFrom,
    v.due,
    v.claimFrom,
    v.openedAt,
  ].filter((t): t is number => t !== null);
  const offsets = [
    0,
    1,
    -1,
    SLOT,
    -SLOT,
    M,
    -M,
    M + 1,
    -M - 1,
    M + SLOT,
    -M - SLOT,
  ];
  return marks.flatMap((t) => offsets.map((d) => t + d));
}

const arbView = fc
  .record({
    key: fc.constantFrom(...FIXTURE_KEYS),
    rewardsTo: fc.boolean(),
    proceedsTo: fc.boolean(),
    registered: fc.boolean(),
    withdrawable: fc.constantFrom(0n, 1n, 5_000_000n),
    // An offer's expiry is a wall-clock instant (now + lifetime, or KeepLending `until`), not a slot start.
    expiryMs: fc.constantFrom(0, 1, 500, 999),
  })
  .map(({ key, rewardsTo, proceedsTo, registered, withdrawable, expiryMs }) => {
    const fixture = view(key);
    const v = {
      ...fixture,
      expiresAt:
        fixture.expiresAt === null ? null : fixture.expiresAt + expiryMs,
    };
    return {
      ...v,
      terms: {
        ...v.terms,
        rewardsTo: rewardsTo ? "addr_test1qrewards" : null,
        proceedsTo: proceedsTo ? "addr_test1qproceeds" : null,
      },
      stake: { ...v.stake, registered, withdrawableLovelace: withdrawable },
    } satisfies PositionView;
  });

const arbCase = arbView.chain((v) =>
  fc.record({
    v: fc.constant(v),
    now: fc.oneof(
      fc.constantFrom(...boundaries(v), v.updatedAt),
      fc.integer({
        min: v.updatedAt - 400 * DAY,
        max: v.updatedAt + 400 * DAY,
      }),
    ),
    viewer: fc.record({
      lender: fc.boolean(),
      borrower: fc.boolean(),
      oldBorrower: fc.boolean(),
    }),
    paused: fc.boolean(),
    own: fc.boolean(),
  }),
);

/** Far enough from every boundary that no margin or slot rounding can matter. */
const clear = (v: PositionView, now: number) =>
  [v.expiresAt, v.repayFrom, v.due, v.claimFrom]
    .filter((t): t is number => t !== null)
    .every((t) => Math.abs(t - now) > M + SLOT);

const RUNS = { numRuns: 1_000 };

describe("position matrix: buttons vs the chain (spec 4.1, 4.2)", () => {
  it("every enabled button is a transaction the chain and the SDK accept at that instant", () => {
    fc.assert(
      fc.property(arbCase, ({ v, now, viewer, paused, own }) => {
        const holder = v.holders.lender;
        const vv = own
          ? v
          : { ...v, holders: { ...v.holders, lender: holder ?? OTHER } };
        const a = actionsFor(vv, viewer, {
          now,
          dayMs: DAY,
          address: own ? holder : MOCK_ADDRESS + "x",
          paused,
        });
        const lists: [Who, typeof a.lender][] = [
          ["lender", a.lender],
          ["borrower", a.borrower],
          ["anyone", a.anyone],
        ];
        for (const [who, list] of lists)
          for (const b of list) {
            if (b.enabled)
              expect(
                chainAccepts(vv, who, b.id, now, paused),
                `${who} ${b.id} enabled at ${String(now)} in ${phaseAt(vv, now)}`,
              ).toBe(true);
            else expect((b.reason ?? "").trim().length).toBeGreaterThan(5);
            expect(ACTION_LABEL[b.id].trim().length).toBeGreaterThan(0);
          }
        // A side's list appears only when the viewer holds that side's token.
        if (!viewer.lender) expect(a.lender).toEqual([]);
        if (!viewer.borrower) expect(a.borrower).toEqual([]);
      }),
      RUNS,
    );
  });

  it("every transaction the chain accepts, clear of a boundary, has an enabled button for its holder", () => {
    fc.assert(
      fc.property(arbCase, ({ v, now, viewer, paused }) => {
        fc.pre(clear(v, now));
        const a = actionsFor(v, viewer, {
          now,
          dayMs: DAY,
          address: null,
          paused,
        });
        const enabled = (list: typeof a.lender) =>
          new Set(list.filter((b) => b.enabled).map((b) => b.id));
        const anyone = enabled(a.anyone);
        const sides: [Who, boolean, Set<ActionId>][] = [
          ["lender", viewer.lender, new Set([...enabled(a.lender), ...anyone])],
          [
            "borrower",
            viewer.borrower,
            new Set([...enabled(a.borrower), ...anyone]),
          ],
          // The lender side's list absorbs what anyone may do (no repeated button).
          ["anyone", true, new Set([...enabled(a.lender), ...anyone])],
        ];
        for (const [who, holds, shown] of sides) {
          if (!holds) continue;
          for (const id of Object.keys(ACTION_LABEL) as ActionId[])
            // What anyone may do is checked once, under "anyone".
            if (
              chainAccepts(v, who, id, now, paused) &&
              (who === "anyone" || !chainAccepts(v, "anyone", id, now, paused))
            )
              expect(
                shown.has(id),
                `${who} ${id} missing in ${phaseAt(v, now)}`,
              ).toBe(true);
        }
      }),
      RUNS,
    );
  });

  it("every phase × side has words: no blank, undefined, NaN or 1970 on a card", () => {
    const bad = /undefined|NaN|null|1970|Invalid/;
    const sctx = (now: number) => ({
      now,
      dayMs: DAY,
      ticker: "tUSDC",
      decimals: 6,
      tok: (n: bigint) => `${String(n)} tUSDC`,
      ada: (n: bigint) => `${String(n)} ADA`,
    });
    fc.assert(
      fc.property(
        arbCase,
        fc.constantFrom<Side | null>("lender", "borrower", null),
        fc.boolean(),
        ({ v, now }, side, current) => {
          const s = statusOf(v, side, current, sctx(now));
          expect(s.pill.trim()).not.toBe("");
          expect(s.headline.trim()).not.toBe("");
          const words = [
            s.pill,
            s.headline,
            s.tip ?? "",
            ...s.rows.flatMap((r) => [r.label, r.value, r.tip ?? ""]),
            s.next?.label ?? "",
          ].join(" | ");
          expect(words).not.toMatch(bad);
          if (s.next !== null)
            expect(Number.isFinite(s.next.at) && s.next.at > 0).toBe(true);
          const chip = chipOf(v, side, current, now, DAY, []);
          expect(chip.word.trim()).not.toBe("");
          for (const n of noticesOf(v, now, DAY, [])) {
            expect(n.text.trim()).not.toBe("");
            expect(n.text).not.toMatch(bad);
          }
        },
      ),
      RUNS,
    );
  });
});

interface ActionVectors {
  clock: { repayWindowMs: number; graceMs: number };
  cases: {
    case: string;
    datum: {
      state: "offer" | "active" | "ended";
      expiresAt?: number;
      due?: number | null;
    };
    now: number;
    phase: string;
  }[];
}

describe("docs/v1/vectors/actions.json phases (the SDK and backend run the same table)", () => {
  const table = JSON.parse(
    readFileSync(
      resolve(process.cwd(), "../docs/v1/vectors/actions.json"),
      "utf8",
    ),
  ) as ActionVectors;
  it.each(table.cases)("$case", (c) => {
    const due = c.datum.due ?? null;
    const v = {
      state: c.datum.state,
      expiresAt: c.datum.expiresAt ?? null,
      due,
      repayFrom: due === null ? null : due - table.clock.repayWindowMs,
      claimFrom: due === null ? null : due + table.clock.graceMs,
    };
    expect(phaseAt(v, c.now)).toBe(c.phase);
  });
});

describe("one expiry rule: the offer book and the position page agree (SM-T02)", () => {
  it("SM-T02 the book says 'expiring' exactly when the position page refuses Take as about to expire", () => {
    const keys = FIXTURE_KEYS.filter((k) => view(k).state === "offer");
    fc.assert(
      fc.property(
        fc.constantFrom(...keys),
        fc.integer({ min: 0, max: 999 }),
        fc.integer({ min: -3 * M, max: 3 * M }),
        (key, ms, before) => {
          const base = offerRow(key);
          const expiresAt = (base.expiresAt ?? 0) + ms;
          const o = { ...base, expiresAt };
          const now = expiresAt - M + before;
          fc.pre(now < expiresAt);
          const fill = fillability(o, {
            now,
            paused: false,
            priceFresh: true,
            wallet: {
              spendableLovelace: 10n ** 15n,
              hasCollateral: true,
              address: OTHER,
            },
            wrongNetwork: false,
            pending: new Set(),
          });
          const take = actionsFor(o, NOBODY, {
            now,
            dayMs: DAY,
            address: OTHER,
          }).anyone.find((a) => a.id === "take");
          expect(fill.kind === "expiring").toBe(take?.enabled === false);
        },
      ),
    );
  });
});
