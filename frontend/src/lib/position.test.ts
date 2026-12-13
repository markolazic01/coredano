// The position state machine as the app sees it (spec/v1.md 4.1, 7; STATE_MACHINES.md; INTERFACES.md 3.1, 3.2, 5).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { view } from "../test/views";
import { formatSpan, formatWhen } from "./format";
import {
  MOCK_ADDRESS,
  MOCK_NOW,
  MOCK_PAYOUT,
  SEEDS,
} from "./api/mocks/fixtures";
import { FIXTURE_KEYS, type FixtureKey } from "./api/mocks/ids";
import type { EventView, PositionView } from "./api/schemas";
import {
  ACTION_LABEL,
  actionsFor,
  anyoneActions,
  chipOf,
  refOf,
  stepsOf,
  borrowerActions,
  enabledIds,
  lenderActions,
  NEEDS_FORM,
  nextPeriodEnd,
  NOBODY,
  noticeDue,
  noticesOf,
  phaseAt,
  primaryAction,
  statusOf,
  SUBMIT_MARGIN_MS,
  timelineOf,
  viewerOf,
  type Side,
  NOTICE_MARGIN_MS,
  noticeDeadline,
} from "./position";

const DAY = 86_400_000;
const NOW = MOCK_NOW;
const ctx = { now: NOW, dayMs: DAY, address: null };
const BOTH = { lender: true, borrower: true, oldBorrower: false };
const sctx = {
  now: NOW,
  dayMs: DAY,
  ticker: "tUSDC",
  decimals: 6,
  tok: (n: bigint) => `${String(n / 1_000_000n)} tUSDC`,
  ada: (n: bigint) => `${String(n / 1_000_000n)} ADA`,
};

it("the fixture keys follow the seeds, one position per state", () => {
  expect(SEEDS.map((s) => s.key)).toEqual([...FIXTURE_KEYS]);
});

describe("phaseAt (INTERFACES 3.1 phaseOf; spec 4.1)", () => {
  const v = view("borrower-window");
  const { repayFrom, due, claimFrom } = v as PositionView & {
    repayFrom: number;
    due: number;
    claimFrom: number;
  };
  it("active: before-window → repay-window → grace → claimable, at the exact bounds", () => {
    expect(phaseAt(v, repayFrom - 1)).toBe("before-window");
    expect(phaseAt(v, repayFrom)).toBe("repay-window");
    expect(phaseAt(v, due - 1)).toBe("repay-window");
    expect(phaseAt(v, due)).toBe("grace");
    expect(phaseAt(v, claimFrom - 1)).toBe("grace");
    expect(phaseAt(v, claimFrom)).toBe("claimable");
  });
  it("offer: waiting until expiresAt, expired from it", () => {
    const o = view("lender-waiting");
    const exp = o.expiresAt ?? 0;
    expect(phaseAt(o, exp - 1)).toBe("waiting");
    expect(phaseAt(o, exp)).toBe("expired");
  });
  it("renewable without notice runs; ended and closed are terminal", () => {
    expect(phaseAt(view("lender-running"), NOW + 1000 * DAY)).toBe("running");
    expect(phaseAt(view("lender-proceeds"), 0)).toBe("ended");
    expect(phaseAt(view("closed"), 0)).toBe("closed");
  });
  it("every phase is ordered in time for any active fixture (property)", () => {
    const order = ["before-window", "repay-window", "grace", "claimable"];
    fc.assert(
      fc.property(
        fc.integer({ min: -100 * DAY, max: 300 * DAY }),
        fc.integer({ min: 0, max: 100 * DAY }),
        (t, dt) => {
          const a = order.indexOf(phaseAt(v, NOW + t));
          const b = order.indexOf(phaseAt(v, NOW + t + dt));
          expect(b).toBeGreaterThanOrEqual(a);
        },
      ),
      { seed: 42 },
    );
  });
});

// The whole table: every fixture state, both sides, what is enabled.
const TABLE: Record<FixtureKey, [string, string, string, string]> = {
  "book-safe": ["waiting", "close,setPayouts,transfer", "", "take"],
  "book-renewable": ["waiting", "close,setPayouts,transfer", "", "take"],
  "book-keep": ["waiting", "close,setPayouts,transfer", "", "take"],
  "book-small": ["waiting", "close,setPayouts,transfer", "", "take"],
  "book-big": ["waiting", "close,setPayouts,transfer", "", "take"],
  "lender-waiting": ["waiting", "close,setPayouts,transfer", "", "take"],
  "lender-expired": ["expired", "close,setPayouts,transfer", "", ""],
  "lender-reposted": [
    "waiting",
    "withdraw,close,setPayouts,transfer",
    "",
    "take",
  ],
  "lender-running": [
    "running",
    "withdraw,giveNotice,setPayouts,transfer",
    "giveNotice,transfer",
    "",
  ],
  "lender-lent": [
    "before-window",
    "setPayouts,transfer",
    "transfer",
    "withdraw",
  ],
  "lender-grace": ["grace", "transfer", "repay,transfer", ""],
  "lender-claimable": ["claimable", "withdraw,claim,transfer", "transfer", ""],
  "lender-proceeds": ["ended", "withdraw,close,setPayouts,transfer", "", ""],
  "lender-collateral": ["ended", "withdraw,close,setPayouts,transfer", "", ""],
  "lender-paid-out": ["ended", "close,setPayouts,transfer", "", ""],
  "borrower-window": ["repay-window", "transfer", "repay,transfer", ""],
  "borrower-soon": ["before-window", "setPayouts,transfer", "transfer", ""],
  "borrower-lent": ["before-window", "setPayouts,transfer", "transfer", ""],
  "borrower-grace": ["grace", "transfer", "repay,transfer", ""],
  "borrower-claimable": ["claimable", "claim,transfer", "transfer", ""],
  "borrower-running": [
    "running",
    "giveNotice,setPayouts,transfer",
    "giveNotice,transfer",
    "",
  ],
  "borrower-noticed": ["before-window", "setPayouts,transfer", "transfer", ""],
  "borrower-defaulted": ["ended", "close,setPayouts,transfer", "", ""],
  closed: ["closed", "", "", ""],
};

describe("actions per state and side (spec 4.1 table; STATE_MACHINES 1.3)", () => {
  it.each(FIXTURE_KEYS)("%s", (key) => {
    const v = view(key);
    const [phase, lender, borrower, anyone] = TABLE[key];
    const a = actionsFor(v, BOTH, ctx);
    expect(phaseAt(v, NOW)).toBe(phase);
    expect(enabledIds(a.lender).join(",")).toBe(lender);
    expect(enabledIds(a.borrower).join(",")).toBe(borrower);
    expect(enabledIds(a.anyone).join(",")).toBe(anyone);
  });

  it("every disabled button says why", () => {
    for (const key of FIXTURE_KEYS) {
      const a = actionsFor(view(key), BOTH, ctx);
      for (const b of [...a.lender, ...a.borrower, ...a.anyone])
        expect(
          b.enabled ? b.reason === null : (b.reason ?? "").length > 5,
        ).toBe(true);
    }
  });

  it("a passer-by sees no side buttons, only what anyone may do", () => {
    const a = actionsFor(view("lender-lent"), NOBODY, ctx);
    expect(a.lender).toEqual([]);
    expect(a.borrower).toEqual([]);
  });
});

describe("Repay (SM-R; spec 4.1 window [due − 7d, due + 3d))", () => {
  const v = view("borrower-window");
  const claimFrom = v.claimFrom ?? 0;
  const repay = (now: number) =>
    borrowerActions(v, phaseAt(v, now), { ...ctx, now }).find(
      (a) => a.id === "repay",
    );
  it("is disabled before the window, with the date and 'no early repayment'", () => {
    const r = repay((v.repayFrom ?? 0) - 1);
    expect(r?.enabled).toBe(false);
    expect(r?.reason).toMatch(/Repayment opens on .*no early repayment/);
  });
  it("is enabled in the window and in grace", () => {
    expect(repay(v.repayFrom ?? 0)?.enabled).toBe(true);
    expect(repay(v.due ?? 0)?.enabled).toBe(true);
  });
  it("EC: is refused inside the submit margin before the claim opens", () => {
    expect(repay(claimFrom - SUBMIT_MARGIN_MS - 1)?.enabled).toBe(true);
    const late = repay(claimFrom - SUBMIT_MARGIN_MS);
    expect(late?.enabled).toBe(false);
    expect(late?.reason).toMatch(/Too late/);
  });
  it("is closed once claimable", () => {
    expect(repay(claimFrom)?.reason).toBe(
      "Repayment closed; the lender may claim.",
    );
  });
  it("a renewable loan without notice has no repayment", () => {
    const r = view("borrower-running");
    expect(
      borrowerActions(r, "running", ctx).find((a) => a.id === "repay")?.reason,
    ).toMatch(/no due date/);
  });
  it("an ended or offer position has no borrower buttons", () => {
    expect(borrowerActions(view("lender-proceeds"), "ended", ctx)).toEqual([]);
    expect(borrowerActions(view("book-safe"), "waiting", ctx)).toEqual([]);
  });
});

describe("Claim (SM-D; anyone when proceeds_to is set)", () => {
  it("the lender can claim from claimFrom, not before", () => {
    const v = view("lender-claimable");
    expect(enabledIds(lenderActions(v, "claimable", ctx))).toContain("claim");
    const early = lenderActions(v, "grace", ctx).find((a) => a.id === "claim");
    expect(early?.enabled).toBe(false);
    expect(early?.reason).toMatch(/You can claim on/);
  });
  it("anyone can claim when proceeds_to is set; not otherwise", () => {
    const v = view("lender-claimable");
    expect(enabledIds(anyoneActions(v, "claimable", ctx))).toEqual([]);
    const tagged = { ...v, terms: { ...v.terms, proceedsTo: MOCK_PAYOUT } };
    expect(enabledIds(anyoneActions(tagged, "claimable", ctx))).toEqual([
      "claim",
    ]);
    expect(actionsFor(tagged, BOTH, ctx).anyone).toEqual([]);
  });
});

describe("Take (SM-T)", () => {
  const v = view("book-safe");
  it("refuses one's own offer", () => {
    const own = anyoneActions(v, "waiting", {
      ...ctx,
      address: v.holders.lender,
    });
    expect(own[0]).toMatchObject({
      id: "take",
      enabled: false,
      reason: "This is your own offer.",
    });
    expect(
      anyoneActions(v, "waiting", { ...ctx, address: MOCK_ADDRESS })[0]
        ?.enabled,
    ).toBe(true);
  });
  it("refuses an offer inside the submit margin before expiry", () => {
    const exp = v.expiresAt ?? 0;
    const at = (now: number) => anyoneActions(v, "waiting", { ...ctx, now })[0];
    expect(at(exp - SUBMIT_MARGIN_MS)?.enabled).toBe(true);
    expect(at(exp - SUBMIT_MARGIN_MS + 1)?.reason).toMatch(/about to expire/);
  });
  it("SM-T02 an expiry between slots: the margin counts from the last slot start, as the SDK's upper bound", () => {
    const u = { ...v, expiresAt: (v.expiresAt ?? 0) + 500 };
    const exp = u.expiresAt;
    const at = (now: number) => anyoneActions(u, "waiting", { ...ctx, now })[0];
    expect(at(exp - 500 - SUBMIT_MARGIN_MS)?.enabled).toBe(true);
    expect(at(exp - SUBMIT_MARGIN_MS - 1)?.reason).toMatch(/about to expire/);
  });
  it("an expired offer cannot be taken", () => {
    expect(anyoneActions(v, "expired", ctx)).toEqual([]);
  });
  it("F5 SM-T03 a paused protocol disables Take with the reason, before the sheet opens", () => {
    expect(
      anyoneActions(v, "waiting", {
        ...ctx,
        address: MOCK_ADDRESS,
        paused: true,
      })[0],
    ).toEqual({
      id: "take",
      enabled: false,
      reason: "New loans are paused. Existing loans are not affected.",
    });
    expect(
      anyoneActions(v, "waiting", {
        ...ctx,
        address: MOCK_ADDRESS,
        paused: false,
      })[0]?.enabled,
    ).toBe(true);
  });
});

describe("Change payouts (SM-P04; security review SEC-01)", () => {
  const v = view("borrower-window");
  const repayFrom = v.repayFrom ?? 0;
  const payouts = (now: number) =>
    lenderActions(v, phaseAt(v, now), { ...ctx, now }).find(
      (a) => a.id === "setPayouts",
    );
  it("SM-P04 a dated loan's payouts change only before the repay window opens", () => {
    expect(payouts(repayFrom - SUBMIT_MARGIN_MS - 1)?.enabled).toBe(true);
    for (const now of [
      repayFrom - SUBMIT_MARGIN_MS,
      repayFrom,
      v.claimFrom ?? 0,
    ])
      expect(payouts(now)).toEqual({
        id: "setPayouts",
        enabled: false,
        reason: "Payouts cannot change once the repay window is open.",
      });
  });
  it("SM-P04 a renewable loan without notice, an offer and an ended loan keep it", () => {
    for (const [key, phase] of [
      ["lender-running", "running"],
      ["book-safe", "waiting"],
      ["lender-proceeds", "ended"],
    ] as const)
      expect(
        lenderActions(view(key), phase, ctx).find((a) => a.id === "setPayouts")
          ?.enabled,
      ).toBe(true);
  });
});

// F3: the "X cannot do Y" cases of the @full e2e specs, at the app's action layer.
describe("who cannot act (F3: e2e failing cases as unit tests)", () => {
  const LENDER_ONLY = { lender: true, borrower: false, oldBorrower: false };
  const BORROWER_ONLY = { lender: false, borrower: true, oldBorrower: false };
  const ids = (key: FixtureKey, who: typeof BOTH) => {
    const a = actionsFor(view(key), who, { ...ctx, address: MOCK_ADDRESS });
    return [...a.lender, ...a.borrower, ...a.anyone]
      .filter((b) => b.enabled)
      .map((b) => b.id);
  };
  it("SM-X01 fails: an active loan offers no Close", () => {
    for (const key of [
      "lender-lent",
      "lender-grace",
      "lender-claimable",
    ] as const)
      expect(ids(key, BOTH)).not.toContain("close");
    expect(ids("lender-proceeds", LENDER_ONLY)).toContain("close");
  });
  it("SM-X02 fails: only the lender token holder can close", () => {
    for (const key of [
      "lender-waiting",
      "lender-proceeds",
      "borrower-defaulted",
    ] as const) {
      expect(ids(key, NOBODY)).not.toContain("close");
      expect(ids(key, BORROWER_ONLY)).not.toContain("close");
    }
  });
  it("SM-D02 fails: without proceeds_to a stranger or the borrower cannot claim", () => {
    const v = view("lender-claimable");
    expect(v.terms.proceedsTo).toBeNull();
    expect(ids("lender-claimable", NOBODY)).not.toContain("claim");
    expect(ids("lender-claimable", BORROWER_ONLY)).not.toContain("claim");
    expect(ids("lender-claimable", LENDER_ONLY)).toContain("claim");
  });
  it("SM-R03 fails: only the borrower token holder can repay", () => {
    expect(ids("borrower-window", NOBODY)).not.toContain("repay");
    expect(ids("borrower-window", LENDER_ONLY)).not.toContain("repay");
    expect(ids("borrower-window", BORROWER_ONLY)).toContain("repay");
  });
  it("SM-N01 fails: a Pay back loan never offers notice, to either side", () => {
    for (const key of ["lender-lent", "borrower-window"] as const)
      expect(ids(key, BOTH)).not.toContain("giveNotice");
    expect(ids("lender-running", BOTH)).toContain("giveNotice");
  });
});

describe("no pool or vote actions in the app (owner decision, 12 Dec)", () => {
  it("neither side is offered Change pool or Change vote", () => {
    for (const name of [
      "borrower-window",
      "lender-running",
      "lender-claimable",
    ] as const) {
      const v = view(name);
      const ids = [
        ...lenderActions(v, phaseAt(v, NOW), ctx),
        ...borrowerActions(v, phaseAt(v, NOW), ctx),
      ].map((a) => a.id);
      expect(ids).not.toContain("changePool");
      expect(ids).not.toContain("changeVote");
    }
  });
});

describe("Withdraw rewards (SM-S; spec 4.2)", () => {
  it("the lender withdraws when rewards go to the token holder, not when there is nothing", () => {
    expect(
      enabledIds(lenderActions(view("lender-running"), "running", ctx)),
    ).toContain("withdraw");
    const none = lenderActions(view("lender-grace"), "grace", ctx).find(
      (a) => a.id === "withdraw",
    );
    expect(none).toMatchObject({
      enabled: false,
      reason: "No rewards to withdraw yet.",
    });
    const offer = lenderActions(view("lender-waiting"), "waiting", ctx).find(
      (a) => a.id === "withdraw",
    );
    expect(offer?.reason).toMatch(/nothing is staked/);
  });
  it("with a custom rewards_to anyone may withdraw, and the lender side lists no own button", () => {
    const v = view("lender-lent");
    expect(
      lenderActions(v, "before-window", ctx).some((a) => a.id === "withdraw"),
    ).toBe(false);
    expect(enabledIds(anyoneActions(v, "before-window", ctx))).toEqual([
      "withdraw",
    ]);
    // regression: the lender still sees a Withdraw, under "Anyone can"
    expect(enabledIds(actionsFor(v, BOTH, ctx).anyone)).toEqual(["withdraw"]);
  });
  it("is refused when the stake account is closed", () => {
    const v = view("lender-running");
    const closed = { ...v, stake: { ...v.stake, registered: false } };
    expect(
      lenderActions(closed, "running", ctx).find((a) => a.id === "withdraw")
        ?.reason,
    ).toMatch(/closed/);
  });
});

describe("Give notice (SM-N; UC6)", () => {
  it("either side may give notice once on a running renewable loan", () => {
    expect(
      enabledIds(lenderActions(view("lender-running"), "running", ctx)),
    ).toContain("giveNotice");
    expect(
      enabledIds(borrowerActions(view("borrower-running"), "running", ctx)),
    ).toContain("giveNotice");
  });
  it("NP-09: never twice", () => {
    const v = view("borrower-noticed");
    for (const list of [
      lenderActions(v, "before-window", ctx),
      borrowerActions(v, "before-window", ctx),
    ])
      expect(list.find((a) => a.id === "giveNotice")).toMatchObject({
        enabled: false,
        reason: "Notice was already given.",
      });
  });
  it("a pay-back loan has no notice", () => {
    const v = view("lender-lent");
    expect(
      lenderActions(v, "before-window", ctx).some((a) => a.id === "giveNotice"),
    ).toBe(false);
  });
});

describe("renewable dates (spec 4.1 Due date; SM-N03)", () => {
  const opened = 0;
  const term = 30 * DAY;
  it("next period end is the first opened + k × term after now", () => {
    expect(nextPeriodEnd(opened, term, 0)).toBe(term);
    expect(nextPeriodEnd(opened, term, term - 1)).toBe(term);
    expect(nextPeriodEnd(opened, term, term)).toBe(2 * term);
  });
  it("notice makes it due at the first period end at least the notice period away", () => {
    expect(noticeDue(opened, term, 14 * DAY, 0)).toBe(term);
    expect(noticeDue(opened, term, 14 * DAY, 16 * DAY)).toBe(term);
    expect(noticeDue(opened, term, 14 * DAY, 16 * DAY + 1)).toBe(2 * term);
  });
  it("due is always a period end, ≥ upper + notice and < upper + notice + term (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 365 }),
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 0, max: 2000 * DAY }),
        (termDays, noticeDays, upper) => {
          const t = termDays * DAY;
          const n = noticeDays * DAY;
          const due = noticeDue(opened, t, n, upper);
          expect(due % t).toBe(0);
          expect(due).toBeGreaterThanOrEqual(Math.max(t, upper + n));
          if (upper + n >= t) expect(due).toBeLessThan(upper + n + t);
        },
      ),
      { seed: 42 },
    );
  });
});

describe("statusOf: every state has words (spec 7: no blank states)", () => {
  const sideOf = (k: FixtureKey): Side =>
    k.startsWith("borrower") ? "borrower" : "lender";
  const row = (s: ReturnType<typeof statusOf>, label: string) =>
    s.rows.find((r) => r.label === label)?.value;
  it.each(FIXTURE_KEYS)("%s, for its holder and a passer-by", (key) => {
    const v = view(key);
    for (const side of [sideOf(key), null] as const) {
      const s = statusOf(v, side, key !== "borrower-defaulted", sctx);
      expect(s.pill.length).toBeGreaterThan(2);
      expect(s.headline.length).toBeGreaterThan(3);
      expect(s.headline).not.toMatch(/[.;·]/);
      expect(s.rows.length).toBeLessThanOrEqual(3);
      expect(s.rows.length > 0 || s.tip !== null).toBe(true);
      for (const r of s.rows) {
        expect(r.label.split(" ").length).toBeLessThanOrEqual(3);
        expect(r.value).not.toMatch(/ · /);
      }
    }
  });

  it.each<[FixtureKey, Side, string, string, boolean]>([
    ["lender-waiting", "lender", "Waiting for a borrower", "Offer live", false],
    [
      "lender-reposted",
      "lender",
      "Repaid and reposted",
      "Reposted for the next borrower",
      false,
    ],
    [
      "lender-expired",
      "lender",
      "Expired",
      "Close to take back 300 tUSDC",
      true,
    ],
    [
      "lender-running",
      "lender",
      "Renewing",
      "No repayment until notice",
      false,
    ],
    ["lender-lent", "lender", "Lent", "Lent 620 tUSDC", false],
    ["borrower-lent", "borrower", "Borrowed", "Repay 1200 tUSDC", false],
    ["borrower-soon", "borrower", "Due soon", "Repay 450 tUSDC", false],
    [
      "borrower-window",
      "borrower",
      "Repayment window open",
      "Repay 620 tUSDC",
      true,
    ],
    ["borrower-grace", "borrower", "Past due", "Repay 300 tUSDC now", true],
    ["lender-grace", "lender", "Past due", "Past due", false],
    [
      "borrower-claimable",
      "borrower",
      "Not repaid",
      "The lender may claim",
      false,
    ],
    ["lender-claimable", "lender", "Not repaid", "Claim 3000 ADA", true],
    ["lender-proceeds", "lender", "Repaid", "Close to collect", true],
    ["lender-collateral", "lender", "Defaulted", "Close to collect", true],
    ["lender-paid-out", "lender", "Repaid", "Paid out", false],
    ["closed", "lender", "Closed", "Offer cancelled", false],
  ])("%s (%s): %s", (key, side, pill, headline, urgent) => {
    const s = statusOf(view(key), side, true, sctx);
    expect([s.pill, s.headline, s.urgent]).toEqual([pill, headline, urgent]);
  });

  it("the facts carry the amounts and dates", () => {
    const st = (k: FixtureKey, side: Side) =>
      statusOf(view(k), side, true, sctx);
    expect(row(st("borrower-lent", "borrower"), "Repay window")).toBe(
      "3–13 May 2027",
    );
    expect(row(st("lender-lent", "lender"), "Locked")).toBe("3000 ADA");
    expect(row(st("borrower-window", "borrower"), "You get back")).toBe(
      "3000 ADA",
    );
    expect(row(st("borrower-grace", "borrower"), "Repay before")).toBe(
      "13 Dec 2026",
    );
    expect(row(st("lender-grace", "lender"), "Claim from")).toBe("13 Dec 2026");
    expect(row(st("lender-proceeds", "lender"), "Waiting for you")).toBe(
      "500 tUSDC",
    );
    expect(row(st("lender-collateral", "lender"), "Waiting for you")).toBe(
      "2822 ADA",
    );
    expect(row(st("lender-paid-out", "lender"), "Sent to payout")).toBe(
      "900 tUSDC",
    );
    expect(st("borrower-grace", "borrower").tip).toMatch(
      /the ADA goes to the lender/,
    );
  });

  it("an orphaned borrower token after a default says it no longer does anything", () => {
    const s = statusOf(view("borrower-defaulted"), "borrower", false, sctx);
    expect(s.headline).toBe("The lender took the ADA");
    expect(s.tip).toMatch(
      /You kept the tUSDC; this token no longer does anything/,
    );
  });

  it("a renewable loan past its notice date says what notice now would do", () => {
    const v = view("lender-running");
    const late = statusOf(v, "lender", true, {
      ...sctx,
      now: (v.renewal?.noticeBy ?? 0) + 1,
    });
    const tip = (s: ReturnType<typeof statusOf>) =>
      s.rows.find((r) => r.label === "Notice by")?.tip;
    expect(tip(late)).toMatch(/^Notice given now makes it due on/);
    expect(tip(statusOf(v, "lender", true, sctx))).toMatch(
      /^Notice by then ends it on/,
    );
    // Spec 4.1: the rows always name the next renewal and a notice date still ahead.
    expect(row(statusOf(v, "lender", true, sctx), "Renews on")).toBe(
      "31 Dec 2026",
    );
    expect(row(statusOf(v, "lender", true, sctx), "Notice by")).toBe(
      "17 Dec 2026",
    );
  });

  it("SM-N01 Notice by leaves room for the SDK's validity window", () => {
    const v = view("lender-running");
    const end = v.renewal?.nextPeriodEnd ?? 0;
    const noticeMs = v.clock?.noticeMs ?? 0;
    expect(noticeDeadline(end, noticeMs)).toBe(
      end - noticeMs - NOTICE_MARGIN_MS,
    );
    // At the deadline, notice built now still lands on this period end (its upper bound is at most now + margin).
    const at = noticeDeadline(end, noticeMs);
    expect(
      noticeDue(
        v.openedAt ?? 0,
        v.terms.termMs,
        noticeMs,
        at + NOTICE_MARGIN_MS,
      ),
    ).toBe(end);
    // One instant later the card already points at the next period's deadline.
    const tipAfter = statusOf(v, "lender", true, {
      ...sctx,
      now: at + 1,
    }).rows.find((r) => r.label === "Notice by")?.tip;
    expect(tipAfter).toMatch(/^Notice given now makes it due on/);
  });

  it("closed after repayment or default says so", () => {
    const c = view("closed");
    expect(
      statusOf({ ...c, outcome: "repaid" }, null, true, sctx).headline,
    ).toBe("Closed after repayment");
    expect(
      statusOf({ ...c, outcome: "defaulted" }, null, true, sctx).headline,
    ).toBe("Closed after a default");
    expect(statusOf({ ...c, outcome: null }, null, true, sctx).headline).toBe(
      "Closed",
    );
  });
});

describe("notices (INTERFACES 5)", () => {
  const kinds = (k: FixtureKey, now = NOW) =>
    noticesOf(view(k), now, DAY).map((n) => n.kind);
  it("window open, due soon, notice given", () => {
    expect(kinds("borrower-window")).toEqual(["window-open"]);
    expect(kinds("borrower-soon")).toEqual(["due-soon"]);
    expect(kinds("borrower-lent")).toEqual([]);
    expect(kinds("borrower-noticed")).toEqual(["notice-given"]);
    expect(kinds("borrower-running")).toEqual([]);
  });
  it("repaid, reposted, defaulted", () => {
    expect(kinds("lender-proceeds")).toEqual(["repaid"]);
    expect(kinds("lender-reposted")).toContain("reposted");
    expect(kinds("lender-collateral")).toEqual(["defaulted"]);
  });
  it("an offer waiting longer than a day, by its creation event", () => {
    const v = view("lender-waiting");
    const created = (time: number): EventView[] => [
      { type: "created", txHash: "t", time, cycle: 0, detail: {} },
    ];
    expect(
      noticesOf(v, NOW, DAY, created(NOW - DAY - 1)).map((n) => n.kind),
    ).toEqual(["still-waiting"]);
    expect(
      noticesOf(v, NOW, DAY, created(NOW - DAY)).map((n) => n.kind),
    ).toEqual([]);
  });
  it("the last event wins: a repost after a repayment", () => {
    const v = view("lender-reposted");
    const ev = (type: EventView["type"]): EventView => ({
      type,
      txHash: "t",
      time: NOW,
      cycle: 1,
      detail: {},
    });
    expect(
      noticesOf(v, NOW, DAY, [ev("repaid"), ev("reposted")]).map((n) => n.kind),
    ).toEqual(["reposted"]);
  });
});

describe("timeline (spec 4.1 diagram)", () => {
  it("places today, the window and the due date between opening and the end of grace", () => {
    const v = view("borrower-window");
    const t = timelineOf(v, NOW);
    expect(t).not.toBeNull();
    expect(t?.window).toBeLessThan(t?.due ?? 0);
    expect(t?.today).toBeGreaterThan(t?.window ?? 1);
    expect(timelineOf(v, 0)?.today).toBe(0);
    expect(timelineOf(v, NOW + 1000 * DAY)?.today).toBe(1);
  });
  it("has none without dates (offer, running renewable)", () => {
    expect(timelineOf(view("book-safe"), NOW)).toBeNull();
    expect(timelineOf(view("lender-running"), NOW)).toBeNull();
  });
});

describe("buttons", () => {
  it("labels every action; two need a form first (no pool or vote form: owner decision)", () => {
    expect(Object.keys(ACTION_LABEL)).toHaveLength(10);
    expect([...NEEDS_FORM].sort()).toEqual(["setPayouts", "transfer"]);
  });
  it("puts the urgent action first, and none when nothing is enabled", () => {
    expect(
      primaryAction(
        borrowerActions(view("borrower-window"), "repay-window", ctx),
      ),
    ).toBe("repay");
    expect(
      primaryAction(lenderActions(view("lender-claimable"), "claimable", ctx)),
    ).toBe("claim");
    expect(
      primaryAction([{ id: "repay", enabled: false, reason: "x" }]),
    ).toBeNull();
  });
  it("viewerOf: lender, live borrower, old borrower", () => {
    expect(viewerOf([])).toEqual(NOBODY);
    expect(
      viewerOf([
        { side: "lender", current: true },
        { side: "borrower", current: false },
      ]),
    ).toEqual({
      lender: true,
      borrower: false,
      oldBorrower: true,
    });
    expect(viewerOf([{ side: "borrower", current: true }]).borrower).toBe(true);
  });
});

describe("redesign: the status chip (frame Portfolio)", () => {
  const chip = (k: FixtureKey, side: "lender" | "borrower" | null, now = NOW) =>
    chipOf(view(k), side, true, now, DAY, null);
  it("names each state in a word or two, with a tone", () => {
    expect(chip("lender-lent", "lender")).toEqual({
      word: "Active",
      tone: "active",
    });
    expect(chip("lender-claimable", "lender")).toEqual({
      word: "Claimable",
      tone: "claim",
    });
    expect(chip("borrower-claimable", "borrower")).toEqual({
      word: "Not repaid",
      tone: "ended",
    });
    expect(chip("borrower-window", "borrower")).toEqual({
      word: "Repay open",
      tone: "repay",
    });
    expect(chip("borrower-grace", "borrower")).toEqual({
      word: "Past due",
      tone: "repay",
    });
    expect(chip("borrower-soon", "borrower")).toEqual({
      word: "Due soon",
      tone: "repay",
    });
    expect(chip("borrower-noticed", "borrower")).toEqual({
      word: "Notice given",
      tone: "active",
    });
    expect(chip("lender-running", "lender")).toEqual({
      word: "Renewing",
      tone: "active",
    });
    expect(chip("lender-reposted", "lender").word).toBe("Repaid and reposted");
    // UC1: a fresh offer (under a day old) says what the Lend page's pill says
    const fresh = view("lender-waiting").updatedAt + DAY / 2;
    expect(chip("lender-waiting", "lender", fresh)).toEqual({
      word: "Waiting for a borrower",
      tone: "offer",
    });
    expect(chip("lender-expired", "lender")).toEqual({
      word: "Expired",
      tone: "repay",
    });
    expect(chip("closed", null)).toEqual({ word: "Closed", tone: "ended" });
  });
  it("the repay tone is only for the holder who must act", () => {
    expect(chip("borrower-window", "lender").tone).toBe("active");
    expect(chip("borrower-window", null).tone).toBe("active");
    expect(chip("lender-expired", null).tone).toBe("ended");
  });
  it("collect after the end is the claim tone for the lender only", () => {
    expect(chip("lender-proceeds", "lender")).toEqual({
      word: "Repaid",
      tone: "claim",
    });
    expect(chip("lender-proceeds", null)).toEqual({
      word: "Repaid",
      tone: "ended",
    });
    expect(chip("lender-paid-out", "lender").tone).toBe("ended");
  });
  it("an orphaned borrower token is Defaulted, whatever the position does now", () => {
    expect(
      chipOf(view("borrower-defaulted"), "borrower", false, NOW, DAY),
    ).toEqual({
      word: "Defaulted",
      tone: "ended",
    });
  });
  it("the reference: Loan or Offer and four hex digits", () => {
    expect(refOf({ id: "a7f3deadbeef", state: "active" })).toBe("Loan #A7F3");
    expect(refOf({ id: "d9a0", state: "offer" })).toBe("Offer #D9A0");
  });
});

describe("redesign: the four steps of a dated loan (frame Position)", () => {
  it("none for an offer or a renewable loan without notice", () => {
    expect(stepsOf(view("lender-waiting"), [], "lender", NOW, DAY)).toBeNull();
    expect(stepsOf(view("lender-running"), [], "lender", NOW, DAY)).toBeNull();
  });
  it("posted, taken, the window, the claim; done up to today", () => {
    const v = view("borrower-window");
    const s = stepsOf(v, [], "borrower", NOW, DAY);
    expect(s?.steps.map((x) => x.label)).toEqual([
      "Offer posted",
      "Taken",
      "Repay window",
      "Lender may claim",
    ]);
    expect(s?.steps.map((x) => x.done)).toEqual([true, true, true, false]);
    expect(s?.today).toBeGreaterThanOrEqual(0.5);
    expect(s?.today).toBeLessThan(0.75);
  });
  it("the repay window ends where the lender may claim (grace included, as in the borrow sheet)", () => {
    const v = view("borrower-window");
    const s = stepsOf(v, [], "borrower", NOW, 60_000);
    const repayFrom = v.repayFrom ?? 0;
    const claimFrom = v.claimFrom ?? 0;
    expect(s?.steps[2]?.when).toBe(formatSpan(repayFrom, claimFrom, 60_000));
    expect(s?.steps[3]?.when).toBe(`from ${formatWhen(claimFrom, 60_000)}`);
  });
  it("today moves with the clock and stays on the bar", () => {
    const v = view("lender-lent");
    const at = (now: number) => stepsOf(v, [], "lender", now, DAY)?.today ?? -1;
    const opened = v.openedAt ?? 0;
    const claim = v.claimFrom ?? 0;
    expect(at(opened)).toBe(0.25);
    expect(at(v.repayFrom ?? 0)).toBe(0.5);
    expect(at(claim)).toBe(0.75);
    expect(at(claim + 100 * DAY)).toBe(0.75);
    expect(at(opened + 1)).toBeGreaterThan(0.25);
    expect(at(opened + 1)).toBeLessThan(0.5);
    expect(stepsOf(v, [], "lender", NOW, DAY)?.steps[3]?.label).toBe(
      "Claim if unpaid",
    );
    expect(stepsOf(v, [], null, NOW, DAY)?.steps[3]?.label).toBe("Claimable");
  });
});
