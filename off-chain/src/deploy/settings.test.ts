import { describe, expect, it } from "vitest";
import { SETTINGS } from "./deploy.js";

const DAY = 86_400_000;

describe("deploy Settings", () => {
  it.each(Object.entries(SETTINGS))(
    "%s: the repay window opens after the loan does, for every allowed term",
    (_network, s) => {
      expect(s.repayWindowMs).toBeLessThan(s.minDurationMs);
      expect(s.graceMs).toBeGreaterThanOrEqual(0);
      expect(s.minDurationMs).toBeLessThanOrEqual(s.maxDurationMs);
    },
  );

  it("preprod offers terms from 14 days up to 12 months", () => {
    expect(SETTINGS.preprod.minDurationMs).toBe(14 * DAY);
    expect(SETTINGS.preprod.maxDurationMs).toBe(365 * DAY);
  });

  it("the devnet allows minute-long and 12-month loans", () => {
    expect(SETTINGS.devnet.minDurationMs).toBeLessThanOrEqual(2 * 60_000);
    expect(SETTINGS.devnet.maxDurationMs).toBeGreaterThanOrEqual(365 * DAY);
  });
});
