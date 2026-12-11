import { timeAt } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { network, SYSTEM_START } from "./test/chain.js";
import { acceptTimes, repayRange } from "./validity.js";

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

  it("still ends a repay before default_from when that is sooner", () => {
    const range = repayRange(
      network,
      NOW,
      { repayFrom: NOW - 60_000, defaultFrom: NOW + 5_000 },
      129_600_000,
    );
    expect(timeAt(network, range.invalidHereafter)).toBeLessThan(NOW + 5_000);
  });
});
