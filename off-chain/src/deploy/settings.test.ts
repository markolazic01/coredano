import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { ProtocolSettings } from "../yieldloan/datum.js";
import { SETTINGS, settingsProblem } from "./deploy.js";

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

const admissible: ProtocolSettings = {
  version: 1,
  principal: { policyId: "00".repeat(28), assetName: "" },
  minPrincipal: 1_000_000n,
  minDurationMs: 120_000,
  maxDurationMs: 365 * DAY,
  feeFixedPpm: 0,
  feePerYearPpm: 0,
  repayWindowMs: 60_000,
  graceMs: 60_000,
  maxValidityMs: 600_000,
  treasuryAddress: "addr_test1",
  paused: false,
};

// Mirrors on-chain/validators/settings.ak, is_protocol_settings.
describe("settingsProblem", () => {
  it.each(Object.entries(SETTINGS))("admits the %s values", (_network, s) => {
    const { minDurationMs, maxDurationMs, repayWindowMs, graceMs, maxValidityMs } = s;
    const values = { minDurationMs, maxDurationMs, repayWindowMs, graceMs, maxValidityMs };
    expect(
      settingsProblem({ ...admissible, ...values, minPrincipal: BigInt(s.minPrincipal) }),
    ).toBeNull();
  });

  it("admits zero grace", () => {
    expect(settingsProblem({ ...admissible, graceMs: 0 })).toBeNull();
  });

  it.each([
    ["a window as long as the shortest term", { repayWindowMs: 120_000 }, "repay window"],
    ["an empty window", { repayWindowMs: 0 }, "must not be empty"],
    ["a negative grace", { graceMs: -1 }, "grace"],
    ["min above max", { maxDurationMs: 119_999 }, "max_duration_ms"],
    ["a zero min principal", { minPrincipal: 0n }, "min_principal"],
    ["a negative fee", { feePerYearPpm: -1 }, "fees"],
    ["a zero max validity", { maxValidityMs: 0 }, "max_validity_ms"],
    ["a window under a minute", { repayWindowMs: 59_999 }, "at least a minute"],
    ["a fixed fee above 100%", { feeFixedPpm: 1_000_001 }, "above 100%"],
    ["a yearly fee above 100%", { feePerYearPpm: 1_000_001 }, "above 100%"],
    ["an accept range above three hours", { maxValidityMs: 10_800_001 }, "three hours"],
    ["a short policy id", { principal: { policyId: "00", assetName: "" } }, "principal asset"],
  ])("refuses %s", (_case, change, problem) => {
    expect(settingsProblem({ ...admissible, ...change })).toContain(problem);
  });

  it("orders every loan an admitted Settings value can open", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1_000, max: 1_000_000 }),
        fc.integer({ min: -1_000, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (repayWindowMs, graceMs, extra) => {
          const s = { ...admissible, repayWindowMs, graceMs };
          fc.pre(settingsProblem(s) === null);
          const maturity = s.minDurationMs + extra;
          const repayFrom = maturity - repayWindowMs;
          expect(0).toBeLessThan(repayFrom);
          expect(repayFrom).toBeLessThan(maturity + graceMs);
        },
      ),
    );
  });
});
