import { describe, expect, it } from "vitest";
import {
  formatSpan,
  formatWhen,
  poolLabel,
  formatAda,
  formatDate,
  formatDateRange,
  formatWindow,
  formatDayMonth,
  formatIn,
  formatLeft,
  formatWhole,
  formatToken,
  formatUnits,
  parseUnits,
  shortAddress,
} from "./format";

describe("format", () => {
  it("formats base units with grouping and trimmed decimals", () => {
    expect(formatUnits(1_234_567_890n, 6)).toBe("1,234.57");
    expect(formatUnits(1_000_000n, 6)).toBe("1");
    expect(formatUnits(1_500_000n, 6)).toBe("1.5");
    expect(formatUnits(-2_000_000n, 6)).toBe("-2");
    expect(formatUnits(42n, 0)).toBe("42");
  });

  it("formats ADA, tokens, USD and percentages", () => {
    expect(formatAda(2_000_000_000n)).toBe("2,000 ADA");
    expect(formatToken(494_000_000n, 6, "tUSDC")).toBe("494 tUSDC");
  });

  it("formats dates in UTC", () => {
    expect(formatDate(Date.parse("2026-12-13T18:00:00Z"))).toBe("13 Dec 2026");
  });

  it("shortens long addresses only", () => {
    expect(shortAddress("addr_test1")).toBe("addr_test1");
    expect(shortAddress("addr_test1qz0123456789abcdefghijklmnop")).toBe(
      "addr_test1qz…klmnop",
    );
  });
});

describe("parseUnits", () => {
  it("reads whole and fractional amounts", () => {
    expect(parseUnits("500", 6)).toBe(500_000_000n);
    expect(parseUnits(" 12.5 ", 6)).toBe(12_500_000n);
    expect(parseUnits("1.", 6)).toBe(1_000_000n);
    expect(parseUnits("7", 0)).toBe(7n);
  });

  it("rejects zero, negatives, text and too many decimals", () => {
    expect(parseUnits("0", 6)).toBeNull();
    expect(parseUnits("-1", 6)).toBeNull();
    expect(parseUnits("abc", 6)).toBeNull();
    expect(parseUnits("1.0000001", 6)).toBeNull();
  });
});

describe("dates and countdowns (UX_SPEC.md: dates, not durations)", () => {
  const d = (s: string) => Date.parse(s);
  it("ranges", () => {
    expect(
      formatDateRange(d("2027-03-03T00:00:00Z"), d("2027-03-10T00:00:00Z")),
    ).toBe("3–10 Mar 2027");
    expect(
      formatDateRange(d("2027-02-28T00:00:00Z"), d("2027-03-07T00:00:00Z")),
    ).toBe("28 Feb – 7 Mar 2027");
    expect(
      formatDateRange(d("2026-12-28T00:00:00Z"), d("2027-01-04T00:00:00Z")),
    ).toBe("28 Dec 2026 – 4 Jan 2027");
    expect(
      formatDateRange(d("2027-02-09T10:00:00Z"), d("2027-02-09T10:01:00Z")),
    ).toBe("9 Feb 2027");
  });
  it("windows inside a sentence", () => {
    expect(
      formatWindow(d("2027-03-03T00:00:00Z"), d("2027-03-10T00:00:00Z")),
    ).toBe("between 3 and 10 Mar 2027");
    expect(
      formatWindow(d("2027-02-28T00:00:00Z"), d("2027-03-07T00:00:00Z")),
    ).toBe("between 28 Feb and 7 Mar 2027");
    expect(
      formatWindow(d("2026-12-28T00:00:00Z"), d("2027-01-04T00:00:00Z")),
    ).toBe("between 28 Dec 2026 and 4 Jan 2027");
    expect(
      formatWindow(d("2027-02-09T10:00:00Z"), d("2027-02-09T10:01:00Z")),
    ).toBe("on 9 Feb 2027");
  });
  it("time left and 'in …'", () => {
    expect(formatLeft(3 * 86_400_000 + 5, 0)).toBe("3 d");
    expect(formatLeft(5 * 3_600_000, 0)).toBe("5 h");
    expect(formatLeft(40 * 60_000, 0)).toBe("40 min");
    // seconds under 2 minutes: devnet windows are 1 minute long
    expect(formatLeft(0, 10)).toBe("0 s");
    expect(formatLeft(119_500, 0)).toBe("120 s");
    expect(formatLeft(120_000, 0)).toBe("2 min");
    expect(formatIn(45_000, 0)).toBe("in 45 seconds");
    expect(formatIn(1_000, 0)).toBe("in 1 second");
    expect(formatIn(0, 10)).toBe("in 1 second");
    expect(formatIn(12 * 86_400_000, 0)).toBe("in 12 days");
    expect(formatIn(3_600_000, 0)).toBe("in 1 hour");
    expect(formatIn(120_000, 0)).toBe("in 2 minutes");
  });
  it("whole units and day-month", () => {
    expect(formatWhole(3_571_400_000n, 6)).toBe("3,571");
    expect(formatDayMonth(d("2027-03-03T00:00:00Z"))).toBe("3 Mar");
  });
});

describe("v1 helpers", () => {
  const d = (s: string) => Date.parse(s);
  const t = Date.parse("2026-12-11T14:32:05Z");
  it("formatWhen: a date on real networks, the time without seconds on a 1-minute-day devnet", () => {
    expect(formatWhen(t, 86_400_000)).toBe(formatDate(t));
    expect(formatWhen(t, 60_000)).toBe("11 Dec, 14:32 UTC");
    expect(formatWhen(t, 60_000)).not.toMatch(/:\d\d:\d\d/);
  });
  it("formatSpan: one value per window; devnet times round down, like formatWhen", () => {
    const from = Date.parse("2026-12-12T21:41:30Z");
    const to = Date.parse("2026-12-12T21:44:50Z");
    expect(formatSpan(from, to, 60_000)).toBe("12 Dec, 21:41–21:44 UTC");
    // Regression: the same moment reads the same in a span and alone (13:07 vs 13:08).
    expect(formatSpan(from, to, 60_000)).toContain(
      formatWhen(from, 60_000).split(", ")[1]?.replace(" UTC", "") ?? "x",
    );
    // Across midnight: both ends with their day.
    expect(
      formatSpan(
        Date.parse("2026-12-12T23:59:00Z"),
        Date.parse("2026-12-13T00:02:00Z"),
        60_000,
      ),
    ).toBe("12 Dec, 23:59 UTC – 13 Dec, 00:02 UTC");
    // A window under a minute never shows its end before its start.
    expect(
      formatSpan(
        Date.parse("2026-12-12T21:42:10Z"),
        Date.parse("2026-12-12T21:42:50Z"),
        60_000,
      ),
    ).toBe("12 Dec, 21:42–21:42 UTC");
    expect(
      formatSpan(d("2027-03-03T00:00:00Z"), d("2027-03-10T00:00:00Z")),
    ).toBe("3–10 Mar 2027");
  });
  it("poolLabel: ticker and a short id, or just the id", () => {
    const pools = [{ id: "pool1abcdefghijklmnop", hex: "aa", ticker: "LEAF" }];
    expect(poolLabel(pools, "pool1abcdefghijklmnop")).toBe(
      "LEAF · pool1abcd…mnop",
    );
    expect(poolLabel(pools, "aa")).toBe("LEAF · aa…aa");
    expect(poolLabel([], "pool1zzzzzzzzzzzzzzzz")).toBe("pool1zzzz…zzzz");
    expect(poolLabel(pools, null)).toBe("none");
  });
});
