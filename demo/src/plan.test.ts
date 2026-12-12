// DM-FND-* (DEMO-2): funding runs that may stop after any step, rerun any number of times,
// always reach "ready" and then do nothing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import {
  fundedAt,
  planWallet,
  TARGETS,
  topupAmount,
  type Step,
  type WalletState,
  type WalletTargets,
} from "./plan.js";

const ADA = 1_000_000n;

/** What each step does to the wallet, as the devnet would. */
function apply(state: WalletState, step: Step, target: WalletTargets): WalletState {
  switch (step) {
    case "fund":
      return { ...state, lovelace: state.lovelace + topupAmount(target) * ADA };
    case "collateral":
      return { ...state, hasCollateralUtxo: true };
    case "faucet":
      return { ...state, usdc: state.usdc + 2n * target.usdc };
  }
}

const stateArb: fc.Arbitrary<WalletState> = fc.record({
  lovelace: fc.bigInt({ min: 0n, max: 1_000_000n * ADA }),
  hasCollateralUtxo: fc.boolean(),
  usdc: fc.bigInt({ min: 0n, max: 40_000n * ADA }),
});

void describe("demo funding plan", () => {
  void it("DM-FND-01 property: interrupted runs converge, and a rerun of a ready wallet is a no-op", () => {
    fc.assert(
      fc.property(
        stateArb,
        fc.constantFrom(...Object.values(TARGETS)),
        fc.array(fc.nat({ max: 3 }), { maxLength: 6 }),
        (state, full, stops) => {
          const target = fundedAt(full);
          let s = state;
          for (const stop of stops) {
            const plan = planWallet(s, target);
            assert.deepEqual(plan, [...new Set(plan)]);
            for (const step of plan.slice(0, stop)) s = apply(s, step, full);
          }
          for (const step of planWallet(s, target)) s = apply(s, step, full);
          assert.deepEqual(planWallet(s, target), []);
        },
      ),
      { seed: 42, numRuns: 300 },
    );
  });

  void it("DM-FND-02 passes: a ready wallet needs nothing", () => {
    const t = fundedAt(TARGETS.lender);
    assert.deepEqual(
      planWallet({ lovelace: t.lovelace, hasCollateralUtxo: true, usdc: t.usdc }, t),
      [],
    );
  });

  void it("DM-FND-02 fails: one unit short of a target, or no collateral UTxO, is a step", () => {
    const t = fundedAt(TARGETS.borrower);
    const ready = { lovelace: t.lovelace, hasCollateralUtxo: true, usdc: t.usdc };
    assert.deepEqual(planWallet({ ...ready, lovelace: t.lovelace - 1n }, t), ["fund"]);
    assert.deepEqual(planWallet({ ...ready, usdc: t.usdc - 1n }, t), ["faucet"]);
    assert.deepEqual(planWallet({ ...ready, hasCollateralUtxo: false }, t), ["collateral"]);
    // The buyer holds tUSDC too: it repays a loan whose borrower side it bought (UC9).
    assert.deepEqual(planWallet({ ...ready, usdc: 0n }, fundedAt(TARGETS.buyer)), ["faucet"]);
  });
});
