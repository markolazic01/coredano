import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  customTerm,
  DAY_MS,
  defaultLoanSize,
  isoDay,
  nearestPreset,
  termLabel,
  termPresets,
  termWords,
} from "./terms";

const PREPROD = { minDurationMs: 14 * DAY_MS, maxDurationMs: 365 * DAY_MS };
const DEVNET = { minDurationMs: 120_000, maxDurationMs: 365 * DAY_MS };

describe("term presets (UX_SPEC.md section 6)", () => {
  it("four month chips on preprod: 1, 3, 6, 12 months", () => {
    expect(termPresets("preprod", PREPROD).map((t) => t.label)).toEqual([
      "1 mo",
      "3 mo",
      "6 mo",
      "12 mo",
    ]);
    expect(termPresets("preprod", PREPROD).map((t) => t.ms / DAY_MS)).toEqual([
      30, 91, 182, 365,
    ]);
  });

  it("demo terms only on the devnet, and only when asked", () => {
    expect(termPresets("devnet", DEVNET).length).toBe(4);
    expect(termPresets("devnet", DEVNET, true).map((t) => t.label)).toEqual([
      "5 min",
      "30 min",
      "1 mo",
      "3 mo",
      "6 mo",
      "12 mo",
    ]);
    expect(termPresets("preprod", PREPROD, true).length).toBe(4);
  });

  it("drops chips outside the Settings bounds (FORM-3: may leave none)", () => {
    expect(
      termPresets("preprod", {
        minDurationMs: 100 * DAY_MS,
        maxDurationMs: 200 * DAY_MS,
      }).map((t) => t.label),
    ).toEqual(["6 mo"]);
    expect(
      termPresets("preprod", { minDurationMs: 1, maxDurationMs: 2 }),
    ).toEqual([]);
  });

  it("lend defaults: 45/40/35/30% by term", () => {
    expect([30, 91, 182, 365].map((d) => defaultLoanSize(d * DAY_MS))).toEqual([
      45, 40, 35, 30,
    ]);
  });

  it("the nearest preset is by log distance", () => {
    expect(nearestPreset(60 * DAY_MS).label).toBe("3 mo");
    expect(nearestPreset(45 * DAY_MS).label).toBe("1 mo");
  });
});

describe("labels", () => {
  it.each([
    [91 * DAY_MS, "3 mo", "3 months"],
    [30 * DAY_MS, "1 mo", "1 month"],
    [45 * DAY_MS, "45 d", "45 days"],
    [5 * 60_000, "5 min", "5 minutes"],
    [2 * 3_600_000, "2 h", "2 hours"],
    [120_000, "2 min", "2 minutes"],
    [60_000 * 1440 * 1, "1 d", "1 day"],
  ])("%s ms is %s / %s", (ms, label, words) => {
    expect(termLabel(ms)).toBe(label);
    expect(termWords(ms)).toBe(words);
  });
});

describe("custom term", () => {
  const now = Date.parse("2026-12-11T00:00:00Z");
  it("rounds to whole days from now", () => {
    expect(customTerm("2027-01-31", now, PREPROD)).toBe(51 * DAY_MS);
  });
  it("rejects an unreadable date", () => {
    expect(customTerm("nope", now, PREPROD)).toBeNull();
  });
  it("is always inside the Settings bounds (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: -400, max: 900 }), (days) => {
        const ms = customTerm(isoDay(now + days * DAY_MS), now, PREPROD);
        expect(ms).not.toBeNull();
        expect(ms).toBeGreaterThanOrEqual(PREPROD.minDurationMs);
        expect(ms).toBeLessThanOrEqual(PREPROD.maxDurationMs);
      }),
    );
  });
});
