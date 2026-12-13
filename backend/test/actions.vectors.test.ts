// docs/v1/vectors/actions.json (spec/v1.md 4.1, 4.2: phase and who may act at each instant, made
// by scripts/gen-action-vectors.mjs) against the backend's phaseOf and actionsOf: a holder may do
// `anyone` plus their side's list. The SDK runs the same table against availableActions.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { actionsOf, phaseOf } from "../src/rules.js";
import type { EndOfTerm, LoanTerms, Phase, PositionDatum } from "../src/domain.js";

interface ActionCase {
  case: string;
  datum: {
    state: "offer" | "active" | "ended";
    end: EndOfTerm;
    expiresAt?: number;
    openedAt?: number;
    due?: number | null;
    holds?: "nothing" | "proceeds" | "collateral";
  };
  payouts: { rewardsTo: boolean; proceedsTo: boolean };
  now: number;
  phase: Phase;
  actions: Record<"none" | "lender" | "borrower" | "both", string[]>;
}
interface ActionVectors {
  termMs: number;
  clock: { repayWindowMs: number; graceMs: number; noticeMs: number };
  cases: ActionCase[];
}

const table = JSON.parse(
  readFileSync(resolve(__dirname, "../../docs/v1/vectors/actions.json"), "utf8"),
) as ActionVectors;

function datumOf(c: ActionCase): PositionDatum {
  const terms: LoanTerms = {
    principal: { policyId: "", assetName: "" },
    principalAmount: 1n,
    ratioBps: 30_000,
    minCollateralLovelace: 1n,
    termMs: table.termMs,
    end: c.datum.end,
    rewardsTo: c.payouts.rewardsTo ? "addr_test1rewards" : null,
    proceedsTo: c.payouts.proceedsTo ? "addr_test1proceeds" : null,
  };
  switch (c.datum.state) {
    case "offer":
      return { state: "offer", terms, cycle: 0, expiresAt: c.datum.expiresAt ?? 0 };
    case "active":
      return {
        state: "active",
        terms,
        cycle: 0,
        collateralLovelace: 1n,
        openedAt: c.datum.openedAt ?? 0,
        due: c.datum.due ?? null,
        clock: table.clock,
      };
    case "ended":
      return { state: "ended", terms, cycle: 0, holds: c.datum.holds ?? "nothing" };
  }
}

const HOLDS = {
  none: { lender: false, borrower: false },
  lender: { lender: true, borrower: false },
  borrower: { lender: false, borrower: true },
  both: { lender: true, borrower: true },
} as const;

describe("actions vectors: phase × instant × payouts × holdings (spec 4.1, 4.2)", () => {
  it.each(table.cases)("$case $payouts", (c) => {
    const d = datumOf(c);
    expect(phaseOf(d, c.now)).toBe(c.phase);
    // The vectors assume rewards to withdraw and Settings not paused.
    const a = actionsOf(d, c.now, { paused: false, withdrawableLovelace: 1n });
    for (const key of Object.keys(HOLDS) as (keyof typeof HOLDS)[]) {
      const h = HOLDS[key];
      const ids = new Set([
        ...a.anyone,
        ...(h.lender ? a.lender : []),
        ...(h.borrower ? a.borrower : []),
      ]);
      expect([...ids].sort(), key).toEqual(c.actions[key]);
    }
  });
});
