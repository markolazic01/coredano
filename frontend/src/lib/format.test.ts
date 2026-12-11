import { describe, expect, it } from "vitest";
import {
  adaToLovelace,
  formatAda,
  formatDate,
  formatPct,
  formatTerm,
  formatToken,
  formatUnits,
  formatUsd,
  lovelaceToAda,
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
    expect(formatUsd(0.6)).toBe("$0.60");
    expect(formatPct(5.2)).toBe("5.20%");
    expect(formatPct(40, 0)).toBe("40%");
  });

  it("formats dates in UTC", () => {
    expect(formatDate(Date.parse("2026-12-13T18:00:00Z"))).toBe("13 Dec 2026");
  });

  it("formats a term in its plainest unit", () => {
    expect(formatTerm(30 * 86_400_000)).toBe("30 days");
    expect(formatTerm(86_400_000)).toBe("1 day");
    expect(formatTerm(3_600_000)).toBe("1 hour");
    expect(formatTerm(5 * 60_000)).toBe("5 minutes");
    expect(formatTerm(90_000)).toBe("90 seconds");
  });

  it("shortens long addresses only", () => {
    expect(shortAddress("addr_test1")).toBe("addr_test1");
    expect(shortAddress("addr_test1qz0123456789abcdefghijklmnop")).toBe(
      "addr_test1qz…klmnop",
    );
  });

  it("converts ADA and lovelace", () => {
    expect(adaToLovelace(1.5)).toBe(1_500_000n);
    expect(lovelaceToAda(2_500_000n)).toBe(2.5);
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
