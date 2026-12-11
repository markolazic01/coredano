import { slotAt, timeAt } from "@meshsdk/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { YieldLoanError } from "./data.js";
import { network, SYSTEM_START } from "./test/chain.js";
import { acceptTimes, claimRange, repayRange, submitMarginMs } from "./validity.js";

const NOW = SYSTEM_START + 3_600_000;
const settings = { maxValidityMs: 600_000, repayWindowMs: 60_000, graceMs: 60_000 };

// A node turns a validity bound into POSIX time only up to its forecast
// horizon (3k/f slots past the tip); a later bound fails with PastHorizon.
describe("validity ranges stay inside the forecast horizon", () => {
  it("ends an accept within the usable horizon", () => {
    const times = acceptTimes(
      network,
      NOW,
      { expiresAt: NOW + 3_600_000, durationMs: 300_000 },
      settings,
      30_000,
    );
    expect(timeAt(network, times.range.invalidHereafter)).toBeLessThanOrEqual(NOW + 20_000);
    expect(times.openedAt).toBeGreaterThan(NOW);
  });

  it("ends a repay within the usable horizon, not at default_from", () => {
    const range = repayRange(
      network,
      NOW,
      { repayFrom: NOW - 60_000, defaultFrom: NOW + 3 * 86_400_000 },
      129_600_000,
    );
    expect(timeAt(network, range.invalidHereafter)).toBeLessThanOrEqual(NOW + 86_400_000);
    expect(timeAt(network, range.invalidHereafter)).toBeGreaterThan(NOW);
  });

  it("refuses a repay when the horizon leaves no time at all", () => {
    const loan = { repayFrom: NOW - 60_000, defaultFrom: NOW + 90_000 };
    expect(() => repayRange(network, NOW, loan, 1)).toThrow("forecast horizon");
  });

  it("still ends a repay by default_from when that is sooner", () => {
    const range = repayRange(
      network,
      NOW,
      { repayFrom: NOW - 60_000, defaultFrom: NOW + 90_000 },
      129_600_000,
    );
    expect(timeAt(network, range.invalidHereafter)).toBeLessThanOrEqual(NOW + 90_000);
  });
});

const reasonOf = (run: () => unknown): string => {
  try {
    run();
    return "built";
  } catch (error) {
    if (error instanceof YieldLoanError) return error.reason;
    throw error;
  }
};

/** The first moment of the first slot at or after `t`. */
const slotStart = (t: number) => timeAt(network, slotAt(network, t, "up"));

const horizons = fc.constantFrom(30_000, 129_600_000);
const offsets = fc.integer({ min: -200_000, max: 400_000 });

// Exact boundaries: each time either builds a range that fits, or is refused
// with the one reason that matches (LC-11, LC-12).
describe("boundaries, for any time", () => {
  it("accept: refused as too-late exactly when expires_at is inside the submit margin", () => {
    fc.assert(
      fc.property(offsets, horizons, (toExpiry, horizonMs) => {
        const loan = { expiresAt: NOW + toExpiry, durationMs: 300_000 };
        const reason = reasonOf(() => acceptTimes(network, NOW, loan, settings, horizonMs));
        expect(reason).toBe(toExpiry < submitMarginMs(horizonMs) ? "too-late" : "built");
        if (reason !== "built") return;
        const times = acceptTimes(network, NOW, loan, settings, horizonMs);
        expect(times.openedAt).toBeGreaterThan(NOW);
        expect(times.openedAt).toBeLessThanOrEqual(loan.expiresAt);
        expect(times.openedAt).toBeLessThan(times.repayFrom);
        expect(times.repayFrom).toBeLessThan(times.defaultFrom);
      }),
    );
  });

  it("repay: too-early before the first slot of the window, too-late inside the margin, else a range that fits", () => {
    fc.assert(
      fc.property(offsets, fc.integer({ min: 1, max: 400_000 }), horizons, (toOpen, width, h) => {
        const loan = { repayFrom: NOW + toOpen, defaultFrom: NOW + toOpen + width };
        const reason = reasonOf(() => repayRange(network, NOW, loan, h));
        const expected =
          slotStart(loan.repayFrom) > NOW
            ? "too-early"
            : loan.defaultFrom - NOW < submitMarginMs(h)
              ? "too-late"
              : "built";
        expect(reason).toBe(expected);
        if (reason !== "built") return;
        const range = repayRange(network, NOW, loan, h);
        expect(timeAt(network, range.invalidBefore)).toBeGreaterThanOrEqual(loan.repayFrom);
        expect(timeAt(network, range.invalidBefore)).toBeLessThanOrEqual(NOW);
        expect(timeAt(network, range.invalidHereafter)).toBeLessThanOrEqual(loan.defaultFrom);
        expect(timeAt(network, range.invalidHereafter)).toBeGreaterThan(NOW);
      }),
    );
  });

  it("claim: too-early, retrying at the first slot from default_from, else a range from it", () => {
    fc.assert(
      fc.property(offsets, (toDefault) => {
        const loan = { defaultFrom: NOW + toDefault };
        let retryAt: number | null = null;
        try {
          const range = claimRange(network, NOW, loan);
          expect(timeAt(network, range.invalidBefore ?? 0)).toBeGreaterThanOrEqual(
            loan.defaultFrom,
          );
        } catch (error) {
          if (!(error instanceof YieldLoanError)) throw error;
          retryAt = error.retryAt;
        }
        const opensAt = slotStart(loan.defaultFrom);
        expect(retryAt).toBe(opensAt > NOW ? opensAt : null);
      }),
    );
  });
});
