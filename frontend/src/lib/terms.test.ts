import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  compressedDays,
  DAY_MS,
  daysWords,
  DEVNET_DAY_MS,
  END_TEXT,
  endOfDay,
  isoDay,
  termChip,
  termDaysOf,
  termWords,
} from "./terms";

describe("terms in network days (spec 8: devnet 1 day = 1 minute)", () => {
  it("knows when days are compressed", () => {
    expect(compressedDays(DAY_MS)).toBe(false);
    expect(compressedDays(DEVNET_DAY_MS)).toBe(true);
  });

  it("names a whole number of network days", () => {
    expect(termWords(90 * DAY_MS, DAY_MS)).toBe("90 days");
    expect(termWords(90 * DEVNET_DAY_MS, DEVNET_DAY_MS)).toBe("90 days");
    expect(termWords(DAY_MS, DAY_MS)).toBe("1 day");
    expect(daysWords(1)).toBe("1 day");
  });

  it("falls back to real time for terms that are not whole days", () => {
    expect(termWords(36 * 3_600_000, 7 * DAY_MS)).toBe("2 days");
    expect(termWords(5 * 3_600_000, DAY_MS)).toBe("5 hours");
    expect(termWords(3_600_000, DAY_MS)).toBe("1 hour");
    expect(termWords(90_000, DAY_MS)).toBe("2 minutes");
    expect(termWords(1_000, DAY_MS)).toBe("1 minute");
  });

  it("chips: '90 d', or words when not whole", () => {
    expect(termChip(90 * DAY_MS, DAY_MS)).toBe("90 d");
    expect(termChip(5 * 3_600_000, DAY_MS)).toBe("5 hours");
  });

  it("the back-test term, only for whole days", () => {
    expect(termDaysOf(30 * DEVNET_DAY_MS, DEVNET_DAY_MS)).toBe(30);
    expect(termDaysOf(30 * DEVNET_DAY_MS + 1, DEVNET_DAY_MS)).toBeNull();
  });

  it("round-trips any whole number of days (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3650 }),
        fc.constantFrom(DAY_MS, DEVNET_DAY_MS),
        (d, dayMs) => {
          expect(termDaysOf(d * dayMs, dayMs)).toBe(d);
          expect(termChip(d * dayMs, dayMs)).toBe(`${String(d)} d`);
        },
      ),
      { seed: 42 },
    );
  });
});

describe("end of term (spec 4.3)", () => {
  it("has a label for each choice", () => {
    expect(END_TEXT).toEqual({
      payBack: "Pay back",
      keepLending: "Keep lending",
      renewable: "Renewable",
    });
  });
});

describe("dates for the 'keep lending until' input", () => {
  it("iso day and the end of that day, in UTC", () => {
    const t = Date.parse("2027-06-30T10:00:00Z");
    expect(isoDay(t)).toBe("2027-06-30");
    expect(endOfDay("2027-06-30")).toBe(Date.parse("2027-06-30T23:59:59Z"));
  });
  it("rejects a date that does not parse", () => {
    expect(endOfDay("")).toBeNull();
    expect(endOfDay("next tuesday")).toBeNull();
  });
});
