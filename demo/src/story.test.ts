// DM-STY-*: the seeding runner's decisions, checked step by step and against a model chain
// that refuses what the validator refuses (model.ts).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import { positionView } from "./fixtures.js";
import { ModelChain, type ModelView } from "./model.js";
import { scenario, SCENARIOS } from "./scenarios.js";
import {
  findPosition,
  meetsExpectation,
  nextStep,
  planRound,
  stepDone,
  SUBMIT_MARGIN_MS,
  usable,
  WAIT_MARGIN_MS,
} from "./story.js";

const addr = (label: string) => `addr_${label.replace(/ /g, "_")}`;
const byId = scenario;
const repaid = byId("ended-repaid");
const defaulted = byId("ended-defaulted");
const sold = byId("loan-sold");
const notice = byId("loan-notice-given");
const cancelled = byId("closed-cancelled");

const active = (due: number | null, phase: ModelView["phase"], over = {}) =>
  positionView({
    state: "active",
    phase,
    due,
    repayFrom: due === null ? null : due - 60_000,
    claimFrom: due === null ? null : due + 60_000,
    holders: { lender: addr(repaid.lender), borrower: addr("Borrower") },
    ...over,
  });

void describe("seeding story, one scenario", () => {
  void it("DM-STY-01 passes: each step is read from the position", () => {
    assert.deepEqual(nextStep(repaid, null, 0, addr), {
      kind: "act",
      step: "create",
      actor: "Lender C",
    });
    assert.deepEqual(nextStep(repaid, positionView(), 0, addr), {
      kind: "act",
      step: "take",
      actor: "Borrower",
    });
    const ended = positionView({
      state: "ended",
      phase: "ended",
      holds: "proceeds",
      outcome: "repaid",
    });
    assert.deepEqual(nextStep(repaid, ended, 0, addr), { kind: "done" });
    assert.ok(
      stepDone(
        "close",
        cancelled,
        positionView({ state: "closed", phase: "closed", outcome: "cancelled" }),
        addr,
      ),
    );
    assert.ok(
      stepDone(
        "transfer-lender",
        sold,
        positionView({ holders: { lender: addr("Buyer"), borrower: null } }),
        addr,
      ),
    );
  });

  void it("DM-STY-01 fails: a done step is never proposed again", () => {
    // Taken already: no second Take even though the path starts over in a rerun.
    const next = nextStep(repaid, active(1e6, "before-window"), 0, addr);
    assert.notEqual(next.kind === "act" ? next.step : null, "take");
    // Notice given (due set): the notice step is done.
    assert.ok(stepDone("notice", notice, active(5e6, "before-window"), addr));
    assert.ok(!stepDone("notice", notice, active(null, "running"), addr));
  });

  void it("DM-STY-02 passes: repay inside the window, claim after grace, notice on a running loan", () => {
    const due = 1_000_000;
    const open = due - 60_000 + WAIT_MARGIN_MS;
    assert.deepEqual(nextStep(repaid, active(due, "repay-window"), open, addr), {
      kind: "act",
      step: "repay",
      actor: "Borrower",
    });
    const claimAt = due + 60_000 + WAIT_MARGIN_MS;
    assert.deepEqual(nextStep(defaulted, active(due, "claimable"), claimAt, addr), {
      kind: "act",
      step: "claim",
      actor: "Lender B",
    });
    assert.deepEqual(nextStep(notice, active(null, "running"), 0, addr), {
      kind: "act",
      step: "notice",
      actor: "Borrower",
    });
  });

  void it("DM-STY-02 fails: too early waits; too late, expired or off path is stuck", () => {
    const due = 1_000_000;
    assert.deepEqual(nextStep(repaid, active(due, "before-window"), 0, addr), {
      kind: "wait",
      until: due - 60_000 + WAIT_MARGIN_MS,
      why: "repay window opens",
    });
    assert.equal(
      nextStep(repaid, active(due, "grace"), due + 60_000 - SUBMIT_MARGIN_MS, addr).kind,
      "stuck",
    );
    assert.equal(nextStep(repaid, active(due, "claimable"), due + 70_000, addr).kind, "stuck");
    assert.equal(nextStep(repaid, active(null, "running"), 0, addr).kind, "stuck");
    assert.equal(nextStep(defaulted, active(due, "grace"), due + 1, addr).kind, "wait");
    assert.equal(nextStep(repaid, positionView({ phase: "expired" }), 0, addr).kind, "stuck");
    const defaultedView = positionView({
      state: "ended",
      phase: "ended",
      holds: "collateral",
      outcome: "defaulted",
    });
    assert.deepEqual(nextStep(repaid, defaultedView, 0, addr), {
      kind: "stuck",
      why: "the loan defaulted instead",
    });
    assert.equal(nextStep(cancelled, active(due, "before-window"), 0, addr).kind, "stuck");
  });

  void it("DM-STY-02 passes: after a sale the buyer acts as the lender side", () => {
    const claimable = { ...defaulted, buyer: "Buyer" };
    const view = active(1e6, "claimable", {
      holders: { lender: addr("Buyer"), borrower: addr("Borrower B") },
    });
    assert.deepEqual(nextStep(claimable, view, 2e6, addr), {
      kind: "act",
      step: "claim",
      actor: "Buyer",
    });
  });
});

void describe("seeding story, rounds", () => {
  void it("DM-STY-03 passes: one act per wallet per round, in catalogue order", () => {
    const round = planRound(SCENARIOS, new Map(), 0, addr);
    const actors = round.acts.map((a) => a.actor);
    assert.equal(new Set(actors).size, actors.length);
    assert.deepEqual(actors.sort(), ["Lender A", "Lender B", "Lender C"]);
    // The others are due now, not later.
    assert.equal(round.waitUntil, 0);
  });

  void it("DM-STY-03 fails: a second act for a busy wallet is deferred, not run", () => {
    const two = [byId("offer-pay-back"), byId("offer-aggressive")];
    const round = planRound(two, new Map(), 0, addr);
    assert.equal(round.acts.length, 1);
    assert.equal(round.acts[0]?.scenario.id, "offer-pay-back");
  });

  void it("DM-STY-04 finds the most advanced usable position and skips leftovers", () => {
    const amount = (BigInt(repaid.amountUsdc) * 1_000_000n).toString();
    const terms = {
      ...positionView().terms,
      principalAmount: amount,
      termMs: repaid.termMs,
      ratioBps: repaid.ratioBps,
    };
    const lender = { lender: addr(repaid.lender), borrower: null };
    const offer = positionView({ id: "01".repeat(28), terms, holders: lender });
    const taken = active(1e6, "before-window", { id: "02".repeat(28), terms });
    const stranger = positionView({
      id: "03".repeat(28),
      terms,
      holders: { lender: "addr_other", borrower: null },
    });
    assert.equal(findPosition(repaid, [offer, taken, stranger], 0, addr)?.id, taken.id);
    // A loan that missed its window is unusable: the rerun starts a fresh position.
    const missed = active(1e6, "claimable", { id: "04".repeat(28), terms });
    assert.equal(usable(repaid, missed, 2e6, addr), false);
    assert.equal(findPosition(repaid, [missed], 2e6, addr), null);
    // A seeded offer a visitor took is past the scenario: not reused either.
    const offerScenario = byId("offer-pay-back");
    const visitorTook = active(1e6, "before-window", {
      terms: { ...terms, principalAmount: "100000000", termMs: offerScenario.termMs },
      holders: { lender: addr("Lender A"), borrower: "addr_visitor" },
    });
    assert.equal(findPosition(offerScenario, [visitorTook], 0, addr), null);
  });

  void it("DM-STY-04 property: interrupted runs converge to every expectation, then rerun is a no-op", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ acts: fc.nat({ max: 12 }), gapMs: fc.integer({ min: 0, max: 400_000 }) }),
          {
            maxLength: 6,
          },
        ),
        (interruptions) => {
          const chain = new ModelChain(addr);
          let now = 1_000_000;
          const round = () => {
            const views = chain.views(now);
            const found = new Map(SCENARIOS.map((s) => [s.id, findPosition(s, views, now, addr)]));
            return { found, plan: planRound(SCENARIOS, found, now, addr) };
          };
          const run = (maxActs: number) => {
            let acts = 0;
            for (let guard = 0; guard < 500; guard++) {
              const { found, plan } = round();
              if (plan.acts.length === 0 && plan.waitUntil === null) return;
              for (const a of plan.acts) {
                if (acts++ >= maxActs) return;
                chain.act(a.scenario, a.step, a.actor, found.get(a.scenario.id)?.id ?? null, now);
              }
              now = Math.max(now + 1_000, plan.waitUntil ?? now);
            }
            throw new Error("the runner did not settle");
          };
          for (const i of interruptions) {
            run(i.acts);
            now += i.gapMs;
          }
          run(Number.POSITIVE_INFINITY);
          const { found, plan } = round();
          assert.deepEqual(plan.acts, []);
          assert.deepEqual(
            plan.stuck.map((x) => x.scenario.id),
            [],
          );
          for (const s of SCENARIOS) assert.ok(meetsExpectation(s, found.get(s.id) ?? null), s.id);
        },
      ),
      { seed: 2026, numRuns: 150 },
    );
  });
});
