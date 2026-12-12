// DM-CLK-*: the day-to-minute mapping and the loan timeline of spec 4.1, as the demo uses them.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import {
  activePhase,
  daysForTermMs,
  DEVNET_CLOCK,
  DEVNET_SETTINGS,
  dueAtTake,
  noticeDue,
  renewal,
  TERM_PRESETS_DAYS,
  termMsForDays,
  termWords,
  timeline,
} from "./clock.js";

void describe("demo clock", () => {
  void it("DM-CLK-01 passes: on the devnet 1 day = 1 minute, elsewhere 1 day = 1 day", () => {
    assert.deepEqual(
      TERM_PRESETS_DAYS.map((d) => termMsForDays(d, "devnet")),
      [1_800_000, 5_400_000, 10_800_000],
    );
    assert.equal(termMsForDays(30, "preprod"), 2_592_000_000);
    assert.equal(daysForTermMs(5_400_000, "devnet"), 90);
    assert.equal(termWords(1_800_000, "devnet"), "30 days (30 min)");
    assert.equal(termWords(2_592_000_000, "preview"), "30 days");
    assert.equal(termWords(120_000, "devnet"), "2 days (2 min)");
  });

  void it("DM-CLK-01 fails: no term of zero, negative or fractional days", () => {
    assert.throws(() => termMsForDays(0, "devnet"), RangeError);
    assert.throws(() => termMsForDays(1.5, "devnet"), RangeError);
    assert.equal(daysForTermMs(90_500, "devnet"), null);
    assert.equal(termWords(90_500, "devnet"), "90.5 s");
  });

  void it("DM-CLK-02 passes: every preset fits the devnet Settings bounds", () => {
    for (const d of TERM_PRESETS_DAYS) {
      const ms = termMsForDays(d, "devnet");
      assert.ok(ms >= DEVNET_SETTINGS.minDurationMs && ms <= DEVNET_SETTINGS.maxDurationMs);
    }
  });

  void it("DM-CLK-02 fails: a term past the devnet maximum (365 min) is out of bounds", () => {
    assert.ok(termMsForDays(366, "devnet") > DEVNET_SETTINGS.maxDurationMs);
  });

  void it("DM-CLK-03 passes: phases follow due, window and grace (SM-R02, SM-D01 timing)", () => {
    const due = 1_000_000;
    const t = timeline(due, DEVNET_CLOCK);
    assert.deepEqual(t, { due, repayFrom: 940_000, claimFrom: 1_060_000 });
    assert.equal(activePhase(due, t.repayFrom - 1, DEVNET_CLOCK), "before-window");
    assert.equal(activePhase(due, t.repayFrom, DEVNET_CLOCK), "repay-window");
    assert.equal(activePhase(due, due, DEVNET_CLOCK), "grace");
    assert.equal(activePhase(due, t.claimFrom - 1, DEVNET_CLOCK), "grace");
    assert.equal(activePhase(due, t.claimFrom, DEVNET_CLOCK), "claimable");
    assert.equal(activePhase(null, 9e12, DEVNET_CLOCK), "running");
    assert.equal(dueAtTake(5, 120_000, false), 120_005);
    assert.equal(dueAtTake(5, 120_000, true), null);
  });

  void it("DM-CLK-03 property: repay and claim never overlap and leave no gap (SM-G07)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 40 }),
        fc.integer({ min: 0, max: 2 ** 30 }),
        (due, dt) => {
          const now = due - DEVNET_CLOCK.repayWindowMs + dt - 2 ** 29;
          const phase = activePhase(due, now, DEVNET_CLOCK);
          const t = timeline(due, DEVNET_CLOCK);
          const canRepay = phase === "repay-window" || phase === "grace";
          assert.equal(canRepay, now >= t.repayFrom && now < t.claimFrom);
          assert.equal(phase === "claimable", now >= t.claimFrom);
        },
      ),
      { seed: 7, numRuns: 500 },
    );
  });

  void it("DM-CLK-04 passes: notice lands on the first period end at least notice_ms away (SM-N03)", () => {
    const opened = 0;
    const term = 1_800_000;
    // Notice at minute 10: the period end at minute 30 is far enough.
    assert.equal(noticeDue(opened, term, 600_000, 120_000), 1_800_000);
    // Exactly notice_ms before a period end still makes it.
    assert.equal(noticeDue(opened, term, 1_680_000, 120_000), 1_800_000);
    // Before the first period end is reached, k is at least 1.
    assert.equal(noticeDue(opened, term, -10_000_000, 120_000), 1_800_000);
  });

  void it("DM-CLK-04 fails: notice 1 ms too late lands on the next period (EC-06)", () => {
    assert.equal(noticeDue(0, 1_800_000, 1_680_001, 120_000), 3_600_000);
    assert.throws(() => noticeDue(0, 0, 0, 0), RangeError);
  });

  void it("DM-CLK-05 passes: a renewable loan shows its next period end and notice deadline (UC6)", () => {
    assert.deepEqual(renewal(0, 1_800_000, 100, 120_000), {
      nextPeriodEnd: 1_800_000,
      noticeBy: 1_680_000,
    });
    // At a period end the next one is a whole term away.
    assert.equal(renewal(0, 1_800_000, 1_800_000, 120_000).nextPeriodEnd, 3_600_000);
  });

  void it("DM-CLK-05 property: giving notice by noticeBy makes due the next period end", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 40 }),
        fc.integer({ min: 120_000, max: 21_900_000 }),
        fc.integer({ min: 0, max: 2 ** 32 }),
        (opened, term, elapsed) => {
          const now = opened + elapsed;
          const r = renewal(opened, term, now, 0);
          assert.equal(noticeDue(opened, term, now, 0) >= now, true);
          assert.equal(noticeDue(opened, term, r.noticeBy, 0), r.nextPeriodEnd);
        },
      ),
      { seed: 11, numRuns: 500 },
    );
  });
});
