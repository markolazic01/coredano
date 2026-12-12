// DM-DOC-*: DEMO.md's table of seeded positions is generated from the catalogue.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { ROOT } from "./config.js";
import { renderScenarios, withScenarios } from "./docs.js";
import { SCENARIOS } from "./scenarios.js";

void describe("DEMO.md scenarios table", () => {
  void it("DM-DOC-01 passes: every scenario once, with terms in devnet words", () => {
    const table = renderScenarios();
    for (const s of SCENARIOS) assert.equal(table.split(`| \`${s.id}\` |`).length, 2, s.id);
    assert.match(
      table,
      /\| `offer-pay-back` \| .+ \| 100 tUSDC · 300% · 30 days \(30 min\) · Pay me back \| Lender A \| offer \|/,
    );
    assert.match(table, /\| `loan-sold` \| .+ \| Buyer \/ Borrower \| active \|/);
    assert.match(table, /\| `ended-defaulted` \| .+ \| ended, collateral \|/);
  });

  void it("DM-DOC-01 fails: a scenario left out is missing from the table", () => {
    const table = renderScenarios(SCENARIOS.slice(1));
    assert.ok(!table.includes("`offer-pay-back`"));
  });

  void it("DM-DOC-02 passes: DEMO.md holds the current table", () => {
    const doc = readFileSync(resolve(ROOT, "DEMO.md"), "utf8");
    assert.equal(withScenarios(doc, renderScenarios()), doc);
  });

  void it("DM-DOC-02 fails: no markers, or a stale table, is caught", () => {
    assert.throws(() => withScenarios("# DEMO", renderScenarios()), /markers/);
    const stale = `x\n${renderScenarios(SCENARIOS.slice(2))}\n`;
    assert.notEqual(withScenarios(stale, renderScenarios()), stale);
  });
});
