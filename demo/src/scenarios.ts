// What `just demo` puts on the devnet: offers for every end-of-term option and every risk
// label, and loans in every state of spec 4.1, each told as a one-line story the presenter
// can point at (DEMO.md, "What is on the devnet"). Each scenario is a path of actions; the
// runner (story.ts, seed.ts) walks it and a rerun resumes where the last run stopped.
//
// Rules (tests: scenarios.test.ts, ids DM-SCN-*):
//   DM-SCN-01 every scenario's terms fit the devnet Settings (ratio, term, amount)
//   DM-SCN-02 the catalogue covers every end option among open offers, every risk label,
//             and every position state and phase the demo can hold still
//   DM-SCN-03 a scenario's amount identifies it (unique), and each path is a legal walk of 4.1
import { DEVNET_SETTINGS, MINUTE_MS, termMsForDays } from "./clock.js";
import type { EndKind, Holds, Outcome, Phase, PositionState } from "./api.js";
import type { LoanTerms } from "./sdk.js";

export type StepKind =
  "create" | "take" | "notice" | "repay" | "claim" | "close" | "transfer-lender";

export interface Scenario {
  id: string;
  /** What the presenter says about it. */
  story: string;
  lender: string;
  borrower: string | null;
  /** Who receives the lender token (transfer-lender), or the payout address owner. */
  buyer: string | null;
  /** Whole tUSDC; unique in the catalogue, so a rerun finds this scenario's position. */
  amountUsdc: number;
  ratioBps: number;
  termMs: number;
  end: EndKind;
  /** KeepLending: `until = created + keepLendingMs`. */
  keepLendingMs: number | null;
  /** A wallet label whose address receives repayments or claimed collateral (`proceeds_to`). */
  proceedsTo: string | null;
  /** A wallet label whose address receives 90% of the rewards (`rewards_to`). */
  rewardsTo: string | null;
  /** Who gives notice, for Renewable loans. */
  noticeBy: "lender" | "borrower" | null;
  path: StepKind[];
  /** Where it ends up, as `GET /api/positions/:id` will say. */
  expect: {
    state: PositionState;
    phases: Phase[];
    holds?: Holds;
    outcome?: Outcome;
    cycle?: number;
  };
}

const DAY = (d: number) => termMsForDays(d, "devnet");
const SHORT = 2 * MINUTE_MS; // the devnet's minimum term: repayable after 1 min, claimable after 3
const REAL_DAY = 24 * 60 * MINUTE_MS;

/** Offer lifetime for every seeded offer: long enough for a day of demos. */
export const OFFER_LIFETIME_MS = 7 * REAL_DAY;

const base = {
  borrower: null,
  buyer: null,
  keepLendingMs: null,
  proceedsTo: null,
  rewardsTo: null,
  noticeBy: null,
} as const;

export const SCENARIOS: readonly Scenario[] = [
  // Open offers: one per end-of-term option, and every risk label (docs/v1/backtest/risk.json).
  {
    ...base,
    id: "offer-pay-back",
    story: "Offer, Pay me back: 100 tUSDC, 300%, 30 days (safe)",
    lender: "Lender A",
    amountUsdc: 100,
    ratioBps: 30_000,
    termMs: DAY(30),
    end: "payBack",
    path: ["create"],
    expect: { state: "offer", phases: ["waiting"], cycle: 0 },
  },
  {
    ...base,
    id: "offer-keep-lending",
    story: "Offer, Keep lending until tomorrow: 150 tUSDC, 250%, 90 days (balanced)",
    lender: "Lender B",
    amountUsdc: 150,
    ratioBps: 25_000,
    termMs: DAY(90),
    end: "keepLending",
    keepLendingMs: REAL_DAY,
    path: ["create"],
    expect: { state: "offer", phases: ["waiting"], cycle: 0 },
  },
  {
    ...base,
    id: "offer-renewable",
    story: "Offer, Renew with the same borrower: 200 tUSDC, 400%, 180 days (balanced)",
    lender: "Lender C",
    amountUsdc: 200,
    ratioBps: 40_000,
    termMs: DAY(180),
    end: "renewable",
    path: ["create"],
    expect: { state: "offer", phases: ["waiting"], cycle: 0 },
  },
  {
    ...base,
    id: "offer-aggressive",
    story: "Offer, Pay me back: 250 tUSDC, 250%, 180 days (aggressive)",
    lender: "Lender A",
    amountUsdc: 250,
    ratioBps: 25_000,
    termMs: DAY(180),
    end: "payBack",
    path: ["create"],
    expect: { state: "offer", phases: ["waiting"], cycle: 0 },
  },
  {
    ...base,
    id: "offer-custom-payouts",
    story:
      "Offer with custom payouts: rewards to Lender C, repayments to Buyer (anyone may withdraw)",
    lender: "Lender B",
    amountUsdc: 120,
    ratioBps: 40_000,
    termMs: DAY(30),
    end: "payBack",
    rewardsTo: "Lender C",
    proceedsTo: "Buyer",
    path: ["create"],
    expect: { state: "offer", phases: ["waiting"], cycle: 0 },
  },
  // Running loans.
  {
    ...base,
    id: "loan-before-window",
    story: "Loan, Pay me back in 180 days: repayment opens near the end",
    lender: "Lender A",
    borrower: "Borrower",
    amountUsdc: 110,
    ratioBps: 30_000,
    termMs: DAY(180),
    end: "payBack",
    path: ["create", "take"],
    expect: { state: "active", phases: ["before-window"], cycle: 0 },
  },
  {
    ...base,
    id: "loan-repay-soon",
    story: "Loan, Pay me back in 30 days: the repay window opens about 29 minutes after setup",
    lender: "Lender C",
    borrower: "Borrower",
    amountUsdc: 115,
    ratioBps: 30_000,
    termMs: DAY(30),
    end: "payBack",
    path: ["create", "take"],
    expect: {
      state: "active",
      phases: ["before-window", "repay-window", "grace", "claimable"],
      cycle: 0,
    },
  },
  {
    ...base,
    id: "loan-renewing",
    story: "Loan, Renewable every 30 days, no notice: no deadline, renews by itself",
    lender: "Lender C",
    borrower: "Borrower B",
    amountUsdc: 130,
    ratioBps: 30_000,
    termMs: DAY(30),
    end: "renewable",
    path: ["create", "take"],
    expect: { state: "active", phases: ["running"], cycle: 0 },
  },
  {
    ...base,
    id: "loan-notice-given",
    story: "Loan, Renewable, the borrower gave notice: now due at the next period end",
    lender: "Lender B",
    borrower: "Borrower",
    amountUsdc: 140,
    ratioBps: 40_000,
    termMs: DAY(30),
    end: "renewable",
    noticeBy: "borrower",
    path: ["create", "take", "notice"],
    expect: {
      state: "active",
      phases: ["before-window", "repay-window", "grace", "claimable"],
      cycle: 0,
    },
  },
  {
    ...base,
    id: "loan-keep-lending",
    story: "Loan, Keep lending until tomorrow: on repayment the offer is posted again",
    lender: "Lender C",
    borrower: "Borrower B",
    amountUsdc: 160,
    ratioBps: 25_000,
    termMs: DAY(90),
    end: "keepLending",
    keepLendingMs: REAL_DAY,
    path: ["create", "take"],
    expect: { state: "active", phases: ["before-window"], cycle: 0 },
  },
  {
    ...base,
    id: "loan-claimable",
    story: "Loan past due and grace, not repaid: Lender A can claim the ADA now",
    lender: "Lender A",
    borrower: "Borrower B",
    amountUsdc: 170,
    ratioBps: 30_000,
    termMs: SHORT,
    end: "payBack",
    path: ["create", "take"],
    expect: {
      state: "active",
      phases: ["before-window", "repay-window", "grace", "claimable"],
      cycle: 0,
    },
  },
  {
    ...base,
    id: "loan-sold",
    story: "Loan whose lender side was sold: the Buyer now holds the lender token",
    lender: "Lender B",
    borrower: "Borrower",
    buyer: "Buyer",
    amountUsdc: 180,
    ratioBps: 30_000,
    termMs: DAY(90),
    end: "payBack",
    path: ["create", "take", "transfer-lender"],
    expect: { state: "active", phases: ["before-window"], cycle: 0 },
  },
  // Finished loans.
  {
    ...base,
    id: "ended-repaid",
    story: "Repaid: the 190 tUSDC wait at the position until Lender C closes it",
    lender: "Lender C",
    borrower: "Borrower",
    amountUsdc: 190,
    ratioBps: 30_000,
    termMs: SHORT,
    end: "payBack",
    path: ["create", "take", "repay"],
    expect: { state: "ended", phases: ["ended"], holds: "proceeds", outcome: "repaid", cycle: 0 },
  },
  {
    ...base,
    id: "ended-paid-out",
    story: "Repaid straight to the Buyer's address (send repayments to): nothing waits",
    lender: "Lender A",
    borrower: "Borrower B",
    amountUsdc: 210,
    ratioBps: 30_000,
    termMs: SHORT,
    end: "payBack",
    proceedsTo: "Buyer",
    path: ["create", "take", "repay"],
    expect: { state: "ended", phases: ["ended"], holds: "nothing", outcome: "repaid", cycle: 0 },
  },
  {
    ...base,
    id: "ended-defaulted",
    story: "Defaulted: Borrower B did not repay, Lender B claimed the ADA",
    lender: "Lender B",
    borrower: "Borrower B",
    amountUsdc: 220,
    ratioBps: 30_000,
    termMs: SHORT,
    end: "payBack",
    path: ["create", "take", "claim"],
    expect: {
      state: "ended",
      phases: ["ended"],
      holds: "collateral",
      outcome: "defaulted",
      cycle: 0,
    },
  },
  {
    ...base,
    id: "offer-reposted",
    story: "Repaid and reposted (Keep lending): waiting for its second borrower",
    lender: "Lender C",
    borrower: "Borrower",
    amountUsdc: 230,
    ratioBps: 30_000,
    termMs: SHORT,
    end: "keepLending",
    keepLendingMs: REAL_DAY,
    path: ["create", "take", "repay"],
    expect: { state: "offer", phases: ["waiting"], cycle: 1 },
  },
  {
    ...base,
    id: "closed-cancelled",
    story: "Cancelled offer: Lender A took the tUSDC back, the tokens are burned",
    lender: "Lender A",
    amountUsdc: 240,
    ratioBps: 30_000,
    termMs: DAY(30),
    end: "payBack",
    path: ["create", "close"],
    expect: { state: "closed", phases: ["closed"], outcome: "cancelled" },
  },
];

/** Not seeded: `just -f demo/Justfile quick-offer` posts it on demand, so a presenter can take a
 * loan in the app and repay it a minute later (the presets are 30 minutes and up). */
export const QUICK_OFFER: Scenario = {
  ...base,
  id: "quick-offer",
  story: "Quick offer: 50 tUSDC, 300%, 2 minutes (repay window opens about a minute after Take)",
  lender: "Lender A",
  amountUsdc: 50,
  ratioBps: 30_000,
  termMs: SHORT,
  end: "payBack",
  path: ["create"],
  expect: { state: "offer", phases: ["waiting"], cycle: 0 },
};

export interface Bounds {
  minPrincipal: bigint;
  minDurationMs: number;
  maxDurationMs: number;
  minRatioBps: number;
  maxRatioBps: number;
}

export const DEVNET_BOUNDS: Bounds = DEVNET_SETTINGS;

/** Why a scenario cannot be posted under these bounds, or a path breaks spec 4.1 (empty: fine). */
export function scenarioProblems(s: Scenario, bounds: Bounds, decimals = 6): string[] {
  const out: string[] = [];
  const units = BigInt(s.amountUsdc) * 10n ** BigInt(decimals);
  if (!Number.isInteger(s.amountUsdc) || units < bounds.minPrincipal)
    out.push("amount under min_principal");
  if (s.ratioBps < bounds.minRatioBps || s.ratioBps > bounds.maxRatioBps)
    out.push("ratio outside Settings");
  if (s.termMs < bounds.minDurationMs || s.termMs > bounds.maxDurationMs)
    out.push("term outside Settings");
  if ((s.end === "keepLending") !== (s.keepLendingMs !== null))
    out.push("keepLendingMs goes with keepLending only");
  if (s.path[0] !== "create") out.push("a path starts with create");
  const needsBorrower = s.path.some((k) => k === "take");
  if (needsBorrower !== (s.borrower !== null)) out.push("a borrower goes with take");
  if (s.path.includes("transfer-lender") && s.buyer === null) out.push("transfer needs a buyer");
  if (s.path.includes("notice") && (s.end !== "renewable" || s.noticeBy === null)) {
    out.push("notice is for renewable loans, by a named side");
  }
  if (s.path.includes("repay") && s.end === "renewable" && !s.path.includes("notice")) {
    out.push("a renewable loan needs notice before repayment");
  }
  // Legal order (spec 4.1): take after create; notice, repay, claim after take; close last.
  const order: Record<StepKind, StepKind[]> = {
    create: [],
    take: ["create"],
    notice: ["take"],
    repay: ["take"],
    claim: ["take"],
    "transfer-lender": ["create"],
    close: ["create"],
  };
  s.path.forEach((k, i) => {
    for (const before of order[k])
      if (!s.path.slice(0, i).includes(before)) out.push(`${k} before ${before}`);
  });
  if (s.path.includes("repay") && s.path.includes("claim"))
    out.push("repay and claim exclude each other");
  if (s.path.includes("close") && s.path.at(-1) !== "close") out.push("close is the last step");
  if (new Set(s.path).size !== s.path.length) out.push("a step appears twice");
  return out;
}

/** A scenario by id; throws on an unknown id. */
export function scenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (s === undefined) throw new Error(`no scenario ${id}`);
  return s;
}

/** Wallet labels that act in a scenario. */
export function actorsOf(s: Scenario): string[] {
  return [s.lender, s.borrower, s.buyer].filter((x): x is string => x !== null);
}

/** The lender's floor in every seeded offer: 5 ADA (a loan never locks less, spec 3). */
export const MIN_COLLATERAL_LOVELACE = 5_000_000n;

/** The `LoanTerms` (INTERFACES.md 3.1) the lender signs for a scenario created at `now` (DM-SCN-04). */
export function loanTerms(
  s: Scenario,
  principal: { policyId: string; assetName: string; decimals: number },
  now: number,
  addressOf: (label: string) => string,
): LoanTerms {
  return {
    principal: { policyId: principal.policyId, assetName: principal.assetName },
    principalAmount: BigInt(s.amountUsdc) * 10n ** BigInt(principal.decimals),
    ratioBps: s.ratioBps,
    minCollateralLovelace: MIN_COLLATERAL_LOVELACE,
    termMs: s.termMs,
    end:
      s.end === "keepLending"
        ? { kind: "keepLending", until: now + (s.keepLendingMs ?? 0) }
        : { kind: s.end },
    rewardsTo: s.rewardsTo === null ? null : addressOf(s.rewardsTo),
    proceedsTo: s.proceedsTo === null ? null : addressOf(s.proceedsTo),
  };
}
