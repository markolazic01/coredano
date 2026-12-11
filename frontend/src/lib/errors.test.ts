import { describe, expect, it } from "vitest";
import { ApiError } from "./api/client";
import { classifyFailure, friendlyError, SubmitOutcomeUnknown } from "./errors";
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
    ["OutsideValidityIntervalUTxO", /expired/],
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
    expect(classifyFailure(new SubmitOutcomeUnknown("ab", null))).toBe(
      "unknown",
    );
    expect(classifyFailure(new Error("boom"))).toBe("error");
    expect(classifyFailure("text")).toBe("error");
  });
});
