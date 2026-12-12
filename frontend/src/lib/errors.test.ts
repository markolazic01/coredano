import { describe, expect, it } from "vitest";
import { ApiError } from "./api/client";
import {
  classifyFailure,
  friendlyError,
  isYieldLoanError,
  SubmitOutcomeUnknown,
  YIELDLOAN_CODES,
  yieldLoanCopy,
  type YieldLoanCode,
} from "./errors";
import { WalletError } from "./wallet/types";

describe("friendlyError", () => {
  it("uses the wallet's plain message and keeps the raw cause", () => {
    const f = friendlyError(
      new WalletError("sign-declined", "You declined to sign.", { code: 2 }),
    );
    expect(f.message).toBe("You declined to sign.");
    expect(f.detail).toContain('{"code":2}');
  });

  it("explains network and shape errors from the API", () => {
    expect(
      friendlyError(new ApiError(0, "network", "fetch failed")).message,
    ).toMatch(/reach/);
    expect(
      friendlyError(new ApiError(200, "bad-response", "x")).message,
    ).toMatch(/unexpected/);
    expect(
      friendlyError(new ApiError(429, "rate-limited", "Try again in a minute."))
        .message,
    ).toBe("Try again in a minute.");
  });

  it("falls back for anything else", () => {
    expect(friendlyError("boom")).toEqual({
      message: "Something went wrong. Please try again.",
      detail: "boom",
    });
    expect(friendlyError(new Error("x")).detail).toBe("Error: x");
    expect(friendlyError({ a: 1 }).detail).toBe('{"a":1}');
  });
});

describe("ERR-1: builder errors in plain words, and how a flow ended", () => {
  it.each([
    ["Lending needs a wallet address with a stake key", /stake key/],
    ["UTxO Balance Insufficient", /doesn't hold enough/],
    ["OutsideValidityIntervalUTxO", /time window passed/],
  ])("%s", (raw, text) => {
    expect(friendlyError(new Error(raw)).message).toMatch(text);
  });

  it("a timeout from the API is its own sentence", () => {
    expect(friendlyError(new ApiError(0, "timeout", "x")).message).toMatch(
      /not answering/,
    );
  });

  it("classifies declined, taken, unknown and other failures", () => {
    expect(classifyFailure(new WalletError("sign-declined", "no"))).toBe(
      "declined",
    );
    expect(classifyFailure(new Error("BadInputsUTxO"))).toBe("taken");
    expect(
      classifyFailure(new ApiError(400, "submit_rejected", "missing input")),
    ).toBe("taken");
    expect(classifyFailure(new SubmitOutcomeUnknown("ab", null, null))).toBe(
      "unknown",
    );
    expect(classifyFailure(new Error("boom"))).toBe("error");
    expect(classifyFailure("text")).toBe("error");
  });
});

const yl = (
  code: YieldLoanCode,
  message = "raw",
  retryAt: number | null = null,
) =>
  Object.assign(new Error(message), {
    name: "YieldLoanError" as const,
    code,
    retryAt,
  });

describe("YieldLoanError codes (INTERFACES 3.5) in plain words", () => {
  it("recognises the SDK error by shape, and only with a known code", () => {
    expect(isYieldLoanError(yl("gone"))).toBe(true);
    expect(
      isYieldLoanError({
        name: "YieldLoanError",
        code: "nope",
        retryAt: null,
        message: "",
      }),
    ).toBe(false);
    expect(isYieldLoanError(new Error("gone"))).toBe(false);
    expect(isYieldLoanError(null)).toBe(false);
  });

  it("has a sentence for every code, never the raw message alone", () => {
    for (const code of YIELDLOAN_CODES) {
      const text = yieldLoanCopy(yl(code));
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toBe("raw");
    }
  });

  it("names the retry date for too-early, and passes a 'Not enough …' message through", () => {
    expect(
      yieldLoanCopy(yl("too-early", "x", Date.parse("2027-01-05T00:00:00Z"))),
    ).toMatch(/5 Jan 2027/);
    expect(yieldLoanCopy(yl("too-early"))).toBe("Too early for this.");
    expect(
      yieldLoanCopy(yl("insufficient-funds", "Not enough ADA: need 12 more.")),
    ).toBe("Not enough ADA: need 12 more.");
    expect(yieldLoanCopy(yl("insufficient-funds", "utxo balance"))).toMatch(
      /doesn't hold enough/,
    );
  });

  it("friendlyError uses the code's sentence; a gone offer counts as taken", () => {
    expect(friendlyError(yl("paused")).message).toBe(
      "New loans are paused. Existing loans are not affected.",
    );
    expect(classifyFailure(yl("gone"))).toBe("taken");
    expect(classifyFailure(yl("chain"))).toBe("error");
  });
});
