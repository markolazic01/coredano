// DM-CHK-*: the e2e oracles.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { treasuryMinimum, treasuryPaid, validNoticeDue } from "./checks.js";

void describe("e2e oracles", () => {
  void it("DM-CHK-01 passes: 10% rounded up, and 1 ADA at least when paid", () => {
    assert.equal(treasuryMinimum(1_234_567n, 1_000), 123_457n);
    assert.equal(treasuryMinimum(0n, 1_000), 0n);
    assert.equal(treasuryPaid(1_234_567n, 1_000), 1_000_000n);
    assert.equal(treasuryPaid(50_000_000n, 1_000), 5_000_000n);
    assert.equal(treasuryPaid(0n, 1_000), 0n);
  });

  void it("DM-CHK-01 fails: one lovelace short is under the minimum; bad shares are refused", () => {
    assert.ok(123_456n < treasuryMinimum(1_234_567n, 1_000));
    assert.throws(() => treasuryMinimum(1n, 10_001), RangeError);
    assert.throws(() => treasuryMinimum(-1n, 1_000), RangeError);
  });

  void it("DM-CHK-02 passes: a period end at least notice_ms after the notice", () => {
    assert.ok(validNoticeDue(240_000, 0, 120_000, 100_000, 120_000));
  });

  void it("DM-CHK-02 fails: not a period end, period zero, or too close to the notice", () => {
    assert.ok(!validNoticeDue(250_000, 0, 120_000, 0, 120_000));
    assert.ok(!validNoticeDue(0, 0, 120_000, 0, 0));
    assert.ok(!validNoticeDue(240_000, 0, 120_000, 130_000, 120_000));
  });
});
