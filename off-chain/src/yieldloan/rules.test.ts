// The SDK's precondition checks (rules.ts, validity.ts) on their own: the branches the model
// tests do not reach (STATE_MACHINES.md SM-C03, SM-T04 with EC-01, and the too-late refusal).
import { describe, expect, it } from "vitest";

import { bech32Address } from "./data.js";
import { YieldLoanError } from "./errors.js";
import { checkPrice, payoutProblem, termsProblem } from "./rules.js";
import {
  addresses,
  deployment,
  HORIZON_MS,
  network,
  settings,
  SYSTEM_START,
  terms,
} from "./test/fixtures.js";
import type { PriceRecord } from "./types.js";
import { LAG_MS, rangeUntil, submitMarginMs } from "./validity.js";

const loanHash = deployment.loan.scriptHash;

const refusal = (run: () => unknown): YieldLoanError => {
  try {
    run();
  } catch (error) {
    if (error instanceof YieldLoanError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("SM-C03 payout addresses", () => {
  it("SM-C03 passes: a test-network key address, with or without a stake part", () => {
    expect(payoutProblem(addresses.lender, loanHash)).toBeNull();
    expect(payoutProblem(addresses.borrower, loanHash)).toBeNull();
  });

  it("SM-C03 fails: not a payment address, not decodable, or the loan script itself", () => {
    expect(payoutProblem("stake_test1uq", loanHash)).toMatch(/not a payment address/);
    expect(payoutProblem("addr_test1notbech32", loanHash)).toMatch(/not a payable address/);
    const toLoan = bech32Address({ type: "script", hash: loanHash }, null);
    expect(payoutProblem(toLoan, loanHash)).toMatch(/back to the loan script/);
    // Another script is a fine payout.
    const other = bech32Address({ type: "script", hash: "ab".repeat(28) }, null);
    expect(payoutProblem(other, loanHash)).toBeNull();
  });
});

describe("SM-C03 terms inside Settings", () => {
  it("SM-C03 passes: the fixture terms", () => {
    expect(termsProblem(terms, settings, loanHash)).toBeNull();
  });

  it("SM-C03 fails: a collateral floor of zero", () => {
    expect(termsProblem({ ...terms, minCollateralLovelace: 1n }, settings, loanHash)).toBeNull();
    expect(termsProblem({ ...terms, minCollateralLovelace: 0n }, settings, loanHash)).toMatch(
      /collateral floor must be positive/,
    );
  });

  it("SM-C03 fails: a term one ms outside [min_duration_ms, max_duration_ms]", () => {
    for (const termMs of [settings.minDurationMs, settings.maxDurationMs]) {
      expect(termsProblem({ ...terms, termMs }, settings, loanHash)).toBeNull();
    }
    for (const termMs of [settings.minDurationMs - 1, settings.maxDurationMs + 1]) {
      expect(termsProblem({ ...terms, termMs }, settings, loanHash)).toMatch(
        /term must be between/,
      );
    }
  });

  it("SM-C03 fails: an unpayable proceeds address, checked after the bounds", () => {
    expect(
      termsProblem({ ...terms, proceedsTo: "addr_test1notbech32" }, settings, loanHash),
    ).toMatch(/not a payable address/);
    expect(termsProblem({ ...terms, rewardsTo: addresses.other }, settings, loanHash)).toBeNull();
  });
});

describe("SM-T04 EC-01 the price a Take reads", () => {
  const lower = 1_000_000_000;
  const price = (change: Partial<PriceRecord> = {}): PriceRecord => ({
    num: 450_000n,
    den: 1n,
    asOf: lower - 60_000,
    ...change,
  });

  it("SM-T04 passes: inside the bounds, dated at or before the lower bound, young enough", () => {
    expect(() => {
      checkPrice(price(), settings, lower, 0);
    }).not.toThrow();
    expect(() => {
      checkPrice(price({ asOf: lower }), settings, lower, 0);
    }).not.toThrow();
    expect(() => {
      checkPrice(price({ asOf: lower - settings.maxPriceAgeMs }), settings, lower, 0);
    }).not.toThrow();
  });

  it("SM-T04 EC-01 fails: a record dated 1 ms after the lower bound is stale, with retryAt", () => {
    const e = refusal(() => {
      checkPrice(price({ asOf: lower + 1 }), settings, lower, 42);
    });
    expect(e.code).toBe("price-stale");
    expect(e.message).toMatch(/future/);
    expect(e.retryAt).toBe(42);
  });

  it("SM-T04 EC-01 fails: older than max_price_age_ms by 1 ms", () => {
    const e = refusal(() => {
      checkPrice(price({ asOf: lower - settings.maxPriceAgeMs - 1 }), settings, lower, 42);
    });
    expect(e.code).toBe("price-stale");
    expect(e.message).toMatch(/too old/);
  });

  it("SM-T04 fails: zero den, below min_price, above max_price", () => {
    for (const p of [
      price({ den: 0n }),
      price({ num: settings.minPrice.num - 1n }),
      price({ num: settings.maxPrice.num + 1n }),
    ]) {
      expect(
        refusal(() => {
          checkPrice(p, settings, lower, 0);
        }).code,
      ).toBe("price-out-of-bounds");
    }
  });
});

describe("rangeUntil: a built transaction leaves time to sign and submit", () => {
  const now = SYSTEM_START + 3_600_000;
  const margin = submitMarginMs(HORIZON_MS);

  it("passes: starts LAG_MS back and ends at `until` when that is far enough", () => {
    const r = rangeUntil(network, now, now + margin + 5_000, HORIZON_MS);
    expect(r.validFrom).toBe(now - LAG_MS);
    expect(r.validTo).toBe(now + margin + 5_000);
  });

  it("fails too-late: `until` closer than the submit margin", () => {
    const e = refusal(() => rangeUntil(network, now, now + margin - 1_000, HORIZON_MS));
    expect(e.code).toBe("too-late");
  });
});
