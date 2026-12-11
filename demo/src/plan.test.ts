// The demo setup as a state machine (DEMO-2, DEMO-3): runs that may stop after any step,
// rerun any number of times, always reach "ready" and then do nothing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import {
  missingTerms,
  planWallet,
  priceFailure,
  probePrice,
  type Step,
  type WalletState,
  type WalletTargets,
} from "./plan.js";

const ADA = 1_000_000n;
const TERMS = [120_000, 300_000, 1_800_000];
const lender: WalletTargets = {
  lender: true,
  lovelace: 250_000n * ADA,
  usdc: 10_000n,
  terms: TERMS,
};
const borrower: WalletTargets = {
  lender: false,
  lovelace: 25_000n * ADA,
  usdc: 500n,
  terms: TERMS,
};

/** What each step does to the wallet, as the devnet would. */
function apply(state: WalletState, step: Step, target: WalletTargets): WalletState {
  switch (step) {
    case "fund":
      return { ...state, lovelace: state.lovelace + 2n * target.lovelace };
    case "collateral":
      return { ...state, hasCollateralUtxo: true };
    case "faucet":
      return { ...state, usdc: state.usdc + 2n * target.usdc };
    case "delegate":
      return { ...state, delegated: true };
    case "seed":
      return {
        ...state,
        openTerms: [...state.openTerms, ...missingTerms(state.openTerms, target.terms)],
      };
  }
}

const stateArb: fc.Arbitrary<WalletState> = fc.record({
  lovelace: fc.bigInt({ min: 0n, max: 1_000_000n * ADA }),
  hasCollateralUtxo: fc.boolean(),
  usdc: fc.bigInt({ min: 0n, max: 40_000n }),
  delegated: fc.boolean(),
  openTerms: fc.array(fc.constantFrom(...TERMS, 60_000)),
});

interface Model {
  state: WalletState;
  target: WalletTargets;
}

/** One setup run that stops after `stopAfter` steps (a crash, a timeout, Ctrl-C). */
class Run implements fc.Command<Model, { runs: number }> {
  constructor(readonly stopAfter: number) {}
  check = () => true;
  run(m: Model, r: { runs: number }): void {
    r.runs++;
    const plan = planWallet(m.state, m.target);
    // Steps come in a fixed order, each at most once.
    assert.deepEqual(plan.todo, [...new Set(plan.todo)]);
    for (const step of plan.todo.slice(0, this.stopAfter)) m.state = apply(m.state, step, m.target);
    // Every state the setup can be left in has an exit: one complete run finishes it.
    let done = m.state;
    for (const step of planWallet(done, m.target).todo) done = apply(done, step, m.target);
    assert.deepEqual(planWallet(done, m.target).todo, []);
  }
  toString = () => `run(stop after ${String(this.stopAfter)})`;
}

void describe("demo setup plan (model-based)", () => {
  void it("any sequence of interrupted runs converges, and a rerun of a ready wallet is a no-op", () => {
    fc.assert(
      fc.property(
        stateArb,
        fc.boolean(),
        fc.commands([fc.nat({ max: 5 }).map((n) => new Run(n))], { maxCommands: 10 }),
        (state, isLender, cmds) => {
          const target = isLender ? lender : borrower;
          fc.modelRun(() => ({ model: { state, target }, real: { runs: 0 } }), cmds);
        },
      ),
      { seed: 42, numRuns: 300 },
    );
  });

  void it("funds exactly below the target, and never seeds a term twice", () => {
    const ready: WalletState = {
      lovelace: lender.lovelace,
      hasCollateralUtxo: true,
      usdc: lender.usdc,
      delegated: true,
      openTerms: TERMS,
    };
    assert.deepEqual(planWallet(ready, lender).todo, []);
    assert.deepEqual(planWallet({ ...ready, lovelace: lender.lovelace - 1n }, lender).todo, [
      "fund",
    ]);
    assert.deepEqual(planWallet({ ...ready, usdc: lender.usdc - 1n }, lender).todo, ["faucet"]);
    const oneMissing = planWallet({ ...ready, openTerms: [TERMS[0] ?? 0, TERMS[0] ?? 0] }, lender);
    assert.deepEqual(oneMissing, { todo: ["seed"], seedTerms: TERMS.slice(1) });
    // A borrower is never delegated nor seeded.
    assert.deepEqual(planWallet({ ...ready, delegated: false, openTerms: [] }, borrower).todo, []);
  });
});

void describe("price wait (DEMO-3)", () => {
  void it("names the real cause from the last answer", () => {
    assert.match(priceFailure(probePrice(null, null)), /did not answer/);
    const notDeployed = probePrice(503, { error: { code: "not_deployed", message: "x" } });
    assert.match(priceFailure(notDeployed), /no deployment file/);
    assert.match(priceFailure(probePrice(500, "oops")), /answered 500/);
    assert.match(priceFailure(probePrice(200, { adaUsd: null })), /internet access/);
    assert.deepEqual(probePrice(200, { adaUsd: 0.5 }), { kind: "price", usd: 0.5 });
  });
});
