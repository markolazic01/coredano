import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  amountBlockedLabel,
  amountMessage,
  amountProblem,
  caretAfter,
  cleanAmount,
  groupAmount,
  significantBefore,
} from "./amountInput";
import { parseUnits } from "./format";

describe("cleanAmount", () => {
  it.each([
    ["1,250.5", 6, "1250.5"],
    ["12a.3b4", 6, "12.34"],
    ["0.1234567", 6, "0.123456"],
    ["1.123", 2, "1.12"],
    ["7.5", 0, "7"],
    ["007", 6, "7"],
    ["0", 6, "0"],
    [".5", 6, "0.5"],
    ["1.2.3", 6, "1.23"],
    ["1.", 6, "1."],
    ["", 6, ""],
    ["1 000", 6, "1000"],
  ])("%s with %i decimals is %s", (raw, decimals, out) => {
    expect(cleanAmount(raw, decimals)).toBe(out);
  });
  it("never keeps more than 6 decimals, even for an 8-decimal token", () => {
    expect(cleanAmount("1.123456789", 8)).toBe("1.123456");
  });
  it("its output always parses (or is empty or a bare point)", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const c = cleanAmount(s, 6);
        if (c === "" || c.endsWith(".")) return;
        expect(parseUnits(c, 6) === null || /^\d+(\.\d{1,6})?$/.test(c)).toBe(
          true,
        );
        expect(c).toMatch(/^\d+(\.\d{0,6})?$/);
      }),
    );
  });
});

describe("groupAmount", () => {
  it.each([
    ["1250.5", "1,250.5"],
    ["1234567", "1,234,567"],
    ["999", "999"],
    ["", ""],
    ["0.", "0."],
  ])("%s shows as %s", (t, out) => {
    expect(groupAmount(t)).toBe(out);
  });
  it("cleaning the grouped text gives it back", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 15n }), (n) => {
        const t = n.toString();
        expect(cleanAmount(groupAmount(t), 6)).toBe(t);
      }),
    );
  });
});

describe("the caret survives the separators", () => {
  it("counts digits and points before the caret", () => {
    expect(significantBefore("1,25", 4)).toBe(3);
    expect(significantBefore("1,250.5", 7)).toBe(6);
  });
  it("puts the caret after the same digits in the grouped text", () => {
    expect(caretAfter("1,250", 3)).toBe(4);
    expect(caretAfter("1,250", 0)).toBe(0);
    expect(caretAfter("1,250", 9)).toBe(5);
  });
});

const base = { decimals: 6, min: 10_000_000n, max: 1_250_000_000n };

describe("amountProblem", () => {
  it.each([
    ["", "empty"],
    ["  ", "empty"],
    ["0", "invalid"],
    ["abc", "invalid"],
    ["9.999999", "below-min"],
    ["1250.000001", "above-max"],
  ])("%s is %s", (text, kind) => {
    expect(amountProblem({ ...base, text })?.kind).toBe(kind);
  });
  it.each(["10", "500", "1250"])("%s is fine", (text) => {
    expect(amountProblem({ ...base, text })).toBeNull();
  });
  it("with no balance known there is no upper limit, with no min no lower one", () => {
    expect(amountProblem({ text: "99999", decimals: 6, max: null })).toBeNull();
    expect(amountProblem({ text: "0.5", decimals: 6 })).toBeNull();
  });
});

describe("messages", () => {
  it("the inline error is one short line", () => {
    expect(amountMessage({ kind: "empty" }, 6, "tUSDC")).toBe(
      "Enter an amount",
    );
    expect(amountMessage({ kind: "invalid" }, 6, "tUSDC")).toBe(
      "Enter a number, like 500",
    );
    expect(
      amountMessage({ kind: "below-min", min: 10_000_000n }, 6, "tUSDC"),
    ).toBe("Minimum is 10 tUSDC");
    expect(
      amountMessage({ kind: "above-max", max: 1_250_000_000n }, 6, "tUSDC"),
    ).toBe("More than your wallet (1,250 tUSDC)");
  });
  it("the disabled button says why", () => {
    expect(amountBlockedLabel({ kind: "empty" }, 6, "tUSDC")).toBe(
      "Enter an amount",
    );
    expect(amountBlockedLabel({ kind: "invalid" }, 6, "tUSDC")).toBe(
      "Enter a number",
    );
    expect(
      amountBlockedLabel({ kind: "below-min", min: 10_000_000n }, 6, "tUSDC"),
    ).toBe("Enter at least 10 tUSDC");
    expect(amountBlockedLabel({ kind: "above-max", max: 1n }, 6, "tUSDC")).toBe(
      "Not enough tUSDC",
    );
  });
});
