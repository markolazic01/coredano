import { describe, expect, it } from "vitest";
import type { FaucetStatus } from "./api/schemas";
import { faucetRow, faucetShown, waitLabel } from "./faucet";

const NOW = 1_000_000;
const devnet: FaucetStatus = {
  network: "devnet",
  enabled: true,
  cooldownSeconds: 60,
  usdc: {
    amount: 500_000_000n,
    ticker: "tUSDC",
    decimals: 6,
    available: true,
    nextClaimAt: null,
  },
  ada: {
    amount: 1_000_000_000n,
    available: true,
    nextClaimAt: null,
    externalUrl: null,
  },
};
const URL = "https://docs.cardano.org/cardano-testnets/tools/faucet";
const preprod: FaucetStatus = {
  ...devnet,
  network: "preprod",
  ada: { amount: 0n, available: false, nextClaimAt: null, externalUrl: URL },
};
const idle = { kind: "idle" } as const;

describe("faucetRow", () => {
  it("get: an available asset with an amount", () => {
    expect(faucetRow(devnet, "usdc", idle, NOW)).toEqual({
      kind: "get",
      amount: 500_000_000n,
    });
  });

  it("sending and sent come from this tab", () => {
    expect(faucetRow(devnet, "ada", { kind: "sending" }, NOW).kind).toBe(
      "sending",
    );
    expect(
      faucetRow(devnet, "ada", { kind: "sent", txHash: "ab", amount: 7n }, NOW),
    ).toEqual({ kind: "sent", amount: 7n, txHash: "ab" });
  });

  it("cooling until nextClaimAt; a past nextClaimAt is ready again", () => {
    const cooling = {
      ...devnet,
      usdc: { ...devnet.usdc, nextClaimAt: NOW + 5 },
    };
    expect(faucetRow(cooling, "usdc", idle, NOW)).toEqual({
      kind: "cooling",
      amount: 500_000_000n,
      until: NOW + 5,
    });
    expect(faucetRow(cooling, "usdc", idle, NOW + 5).kind).toBe("get");
  });

  it("error keeps the button, with the error", () => {
    const error = new Error("x");
    expect(faucetRow(devnet, "usdc", { kind: "error", error }, NOW)).toEqual({
      kind: "error",
      amount: 500_000_000n,
      error,
    });
  });

  it("external: tADA on preprod with nothing to send; tUSDC never", () => {
    expect(faucetRow(preprod, "ada", idle, NOW)).toEqual({
      kind: "external",
      url: URL,
    });
    const noUsdc = { ...preprod, usdc: { ...preprod.usdc, available: false } };
    expect(faucetRow(noUsdc, "usdc", idle, NOW)).toEqual({
      kind: "unavailable",
    });
  });
});

describe("faucetShown", () => {
  it("passes with a faucet or an external link", () => {
    expect(faucetShown(devnet)).toBe(true);
    expect(faucetShown({ ...preprod, enabled: false })).toBe(true);
  });
  it("fails without a status, or with neither (mainnet)", () => {
    expect(faucetShown(null)).toBe(false);
    expect(faucetShown({ ...devnet, enabled: false })).toBe(false);
  });
});

describe("waitLabel", () => {
  it.each([
    [30_000, "under 1m"],
    [42 * 60_000, "42m"],
    [6 * 3_600_000, "6h"],
    [5 * 3_600_000 + 12 * 60_000, "5h 12m"],
  ])("%i ms reads %s", (ms, text) => {
    expect(waitLabel(ms)).toBe(text);
  });
});
