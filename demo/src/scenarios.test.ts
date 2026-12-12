// DM-SCN-*: the seeded catalogue fits the devnet Settings and covers every option and state.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { ROOT } from "./config.js";
import { daysForTermMs } from "./clock.js";
import {
  actorsOf,
  DEVNET_BOUNDS,
  loanTerms,
  MIN_COLLATERAL_LOVELACE,
  QUICK_OFFER,
  scenario,
  scenarioProblems,
  SCENARIOS,
  type Scenario,
} from "./scenarios.js";
import { demoWallets } from "./wallets.js";

const risk = JSON.parse(readFileSync(resolve(ROOT, "docs/v1/backtest/risk.json"), "utf8")) as {
  rows: { ratio_bps: number; term_days: number; label: string }[];
};
const labelOf = (s: Scenario) =>
  risk.rows.find(
    (r) => r.ratio_bps === s.ratioBps && r.term_days === daysForTermMs(s.termMs, "devnet"),
  )?.label ?? null;

const offer = scenario("offer-pay-back");

void describe("seeded scenarios", () => {
  void it("DM-SCN-01 passes: every scenario fits the devnet Settings and names real wallets", () => {
    const labels = new Set(demoWallets().map((w) => w.label));
    for (const s of [...SCENARIOS, QUICK_OFFER]) {
      assert.deepEqual(scenarioProblems(s, DEVNET_BOUNDS), [], s.id);
      for (const a of [...actorsOf(s), s.proceedsTo, s.rewardsTo]) {
        if (a !== null) assert.ok(labels.has(a), `${s.id}: ${a}`);
      }
    }
  });

  void it("DM-SCN-01 fails: each bound broken by one unit is reported", () => {
    const cases: [Partial<Scenario>, RegExp][] = [
      [{ ratioBps: DEVNET_BOUNDS.minRatioBps - 1 }, /ratio/],
      [{ ratioBps: DEVNET_BOUNDS.maxRatioBps + 1 }, /ratio/],
      [{ termMs: DEVNET_BOUNDS.minDurationMs - 1 }, /term/],
      [{ termMs: DEVNET_BOUNDS.maxDurationMs + 1 }, /term/],
      [{ amountUsdc: 0 }, /min_principal/],
      [{ end: "keepLending" }, /keepLendingMs/],
      [{ keepLendingMs: 1 }, /keepLendingMs/],
    ];
    for (const [over, why] of cases) {
      assert.match(
        scenarioProblems({ ...offer, ...over }, DEVNET_BOUNDS).join("; "),
        why,
        JSON.stringify(over),
      );
    }
  });

  void it("DM-SCN-02 passes: offers for every end option and risk label; every state the demo holds", () => {
    const offers = SCENARIOS.filter((s) => s.expect.state === "offer" && s.expect.cycle === 0);
    assert.deepEqual(
      new Set(offers.map((s) => s.end)),
      new Set(["payBack", "keepLending", "renewable"]),
    );
    assert.deepEqual(new Set(offers.map(labelOf)), new Set(["safe", "balanced", "aggressive"]));
    const shows = new Set(
      SCENARIOS.map(
        (s) =>
          `${s.expect.state}:${s.expect.phases[0] ?? ""}:${s.expect.holds ?? ""}:${String(s.expect.cycle ?? "")}`,
      ),
    );
    for (const want of [
      "offer:waiting::0",
      "offer:waiting::1", // repaid and reposted
      "active:running::0", // renewable, no notice
      "active:before-window::0",
      "ended:ended:proceeds:0",
      "ended:ended:nothing:0",
      "ended:ended:collateral:0",
      "closed:closed::",
    ]) {
      assert.ok(shows.has(want), want);
    }
    // A notice given, a sold lender side, custom payouts and a loan that turns claimable.
    assert.ok(SCENARIOS.some((s) => s.path.includes("notice")));
    assert.ok(SCENARIOS.some((s) => s.path.includes("transfer-lender")));
    assert.ok(SCENARIOS.some((s) => s.rewardsTo !== null && s.proceedsTo !== null));
    assert.ok(
      SCENARIOS.some(
        (s) =>
          s.path.at(-1) === "take" && s.expect.phases.includes("claimable") && s.termMs === 120_000,
      ),
    );
  });

  void it("DM-SCN-03 passes: amounts are unique and every path is a legal walk", () => {
    assert.equal(new Set(SCENARIOS.map((s) => s.amountUsdc)).size, SCENARIOS.length);
    assert.equal(new Set(SCENARIOS.map((s) => s.id)).size, SCENARIOS.length);
  });

  void it("DM-SCN-03 fails: illegal paths are reported", () => {
    const loan = scenario("ended-repaid");
    const cases: [Partial<Scenario>, RegExp][] = [
      [{ path: ["take"] }, /starts with create/],
      [{ path: ["create", "repay"] }, /repay before take/],
      [{ path: ["create", "take", "repay", "claim"] }, /exclude each other/],
      [{ path: ["create", "close", "take"] }, /close is the last/],
      [{ path: ["create", "take", "take"] }, /twice/],
      [{ path: ["create", "take", "notice"] }, /renewable/],
      [{ end: "renewable" }, /needs notice/],
      [{ borrower: null }, /borrower goes with take/],
      [{ path: ["create", "take", "transfer-lender"] }, /needs a buyer/],
    ];
    for (const [over, why] of cases) {
      assert.match(
        scenarioProblems({ ...loan, ...over }, DEVNET_BOUNDS).join("; "),
        why,
        JSON.stringify(over),
      );
    }
  });
});

void describe("seeded terms", () => {
  const principal = { policyId: "11".repeat(28), assetName: "7455534443", decimals: 6 };
  const addr = (l: string) => `addr_${l}`;

  void it("DM-SCN-04 passes: terms carry the amount in units, the until date and the payout addresses", () => {
    const keep = scenario("offer-keep-lending");
    const t = loanTerms(keep, principal, 1_000, addr);
    assert.equal(t.principalAmount, 150_000_000n);
    assert.deepEqual(t.end, { kind: "keepLending", until: 1_000 + 86_400_000 });
    assert.equal(t.minCollateralLovelace, MIN_COLLATERAL_LOVELACE);
    const custom = loanTerms(scenario("offer-custom-payouts"), principal, 0, addr);
    assert.deepEqual([custom.rewardsTo, custom.proceedsTo], ["addr_Lender C", "addr_Buyer"]);
  });

  void it("DM-SCN-04 fails: no payout address unless the scenario names one", () => {
    const t = loanTerms(offer, principal, 0, addr);
    assert.deepEqual([t.rewardsTo, t.proceedsTo], [null, null]);
    assert.deepEqual(t.end, { kind: "payBack" });
  });
});
