import { describe, expect, it } from "vitest";
import {
  lendCheck,
  lendMessage,
  quotedPrincipal,
  type LendInput,
} from "./lendForm";

const input = (o: Partial<LendInput> = {}): LendInput => ({
  amountText: "500",
  decimals: 6,
  minPrincipal: 1_000_000n,
  termMs: 91 * 86_400_000,
  extraPct: 0,
  wallet: { stakeAddress: "stake_test1", principalBalance: 2_000_000_000n },
  ...o,
});

describe("lend form states (FORM-2, FORM-3)", () => {
  it.each<[string, Partial<LendInput>, string]>([
    ["ready", {}, "ready"],
    ["no terms on this deployment", { termMs: null }, "no-terms"],
    ["empty amount", { amountText: " " }, "empty"],
    ["not a number", { amountText: "abc" }, "invalid"],
    ["below the minimum", { amountText: "0.5" }, "below-min"],
    ["extra above 5%", { extraPct: 6 }, "bad-extra"],
    ["extra not a number", { extraPct: Number.NaN }, "bad-extra"],
    ["no wallet", { wallet: null }, "no-wallet"],
    [
      "balance still loading",
      { wallet: { stakeAddress: "s", principalBalance: null } },
      "checking",
    ],
    ["more than the balance", { amountText: "2000.01" }, "exceeds-balance"],
    [
      "no stake key",
      { wallet: { stakeAddress: undefined, principalBalance: 10n ** 12n } },
      "no-stake-key",
    ],
  ])("%s", (_, o, kind) => {
    expect(lendCheck(input(o)).kind).toBe(kind);
  });

  it("every blocked state but no-wallet has a sentence; ready has none", () => {
    for (const o of [
      { termMs: null },
      { amountText: "" },
      { amountText: "x" },
      { amountText: "0.1" },
      { extraPct: 9 },
      { amountText: "5000" },
    ]) {
      expect(lendMessage(lendCheck(input(o)), "tUSDC", 6)).toBeTruthy();
    }
    expect(lendMessage(lendCheck(input()), "tUSDC", 6)).toBeNull();
    expect(
      lendMessage(lendCheck(input({ wallet: null })), "tUSDC", 6),
    ).toBeNull();
    expect(
      lendMessage(lendCheck(input({ amountText: "5000" })), "tUSDC", 6),
    ).toBe("You have 2,000 tUSDC. Lower the amount or get test funds.");
  });

  it("quotes the amount whenever it parses", () => {
    expect(quotedPrincipal(lendCheck(input()))).toBe(500_000_000n);
    expect(quotedPrincipal(lendCheck(input({ amountText: "x" })))).toBeNull();
  });
});
