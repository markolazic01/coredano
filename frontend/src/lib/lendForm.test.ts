import { describe, expect, it } from "vitest";
import {
  addressProblem,
  earliestUntil,
  lendCheck,
  lendMessage,
  postBlockedLabel,
  quotedPrincipal,
  type LendCheck,
  type LendInput,
} from "./lendForm";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-11T12:00:00Z");
const LOAN = `addr_test1wz${"q".repeat(56)}`;
const PAYEE = `addr_test1qz${"p".repeat(101)}`;

const input = (o: Partial<LendInput> = {}): LendInput => ({
  paused: false,
  amountText: "500",
  decimals: 6,
  minPrincipal: 10_000_000n,
  termMs: 90 * DAY,
  now: NOW,
  end: "payBack",
  until: null,
  rewardsTo: "",
  proceedsTo: "",
  pool: "pool1x",
  loanAddress: LOAN,
  wallet: { principalBalance: 2_000_000_000n },
  ...o,
});

describe("UC1 Lend form: can this offer be posted (spec 7, Lend)", () => {
  it("is ready with a wallet, an amount in range, a pool and an end of term", () => {
    expect(lendCheck(input())).toEqual({
      kind: "ready",
      principal: 500_000_000n,
      end: { kind: "payBack" },
    });
    expect(lendCheck(input({ end: "renewable" }))).toMatchObject({
      kind: "ready",
      end: { kind: "renewable" },
    });
  });

  it("is paused before anything else (EC-paused: settings.paused)", () => {
    expect(lendCheck(input({ paused: true, amountText: "" }))).toEqual({
      kind: "paused",
    });
  });

  it("asks for an amount, and a valid one", () => {
    expect(lendCheck(input({ amountText: " " })).kind).toBe("empty");
    expect(lendCheck(input({ amountText: "5x" })).kind).toBe("invalid");
  });

  it("refuses an amount below the minimum, accepts it exactly", () => {
    expect(lendCheck(input({ amountText: "9.99" }))).toEqual({
      kind: "below-min",
      min: 10_000_000n,
    });
    expect(lendCheck(input({ amountText: "10" })).kind).toBe("ready");
  });

  it("UC5: keep lending needs a date at least one term away", () => {
    const earliest = earliestUntil(NOW, 90 * DAY);
    expect(earliest).toBe(NOW + 90 * DAY);
    expect(lendCheck(input({ end: "keepLending" }))).toEqual({
      kind: "bad-until",
      earliest,
    });
    expect(
      lendCheck(input({ end: "keepLending", until: earliest - 1 })).kind,
    ).toBe("bad-until");
    expect(lendCheck(input({ end: "keepLending", until: earliest }))).toEqual({
      kind: "ready",
      principal: 500_000_000n,
      end: { kind: "keepLending", until: earliest },
    });
  });

  it("SM-C03: payout addresses must be wallet addresses on the test network, never the contract", () => {
    expect(lendCheck(input({ rewardsTo: "addr1qxyz" }))).toMatchObject({
      kind: "bad-address",
      field: "rewardsTo",
    });
    expect(lendCheck(input({ proceedsTo: LOAN }))).toMatchObject({
      kind: "bad-address",
      field: "proceedsTo",
      why: expect.stringMatching(/contract/) as unknown,
    });
    expect(
      lendCheck(input({ rewardsTo: PAYEE, proceedsTo: ` ${PAYEE} ` })).kind,
    ).toBe("ready");
  });

  it("needs a pool", () => {
    expect(lendCheck(input({ pool: null })).kind).toBe("no-pool");
  });

  it("without a wallet, waiting for the balance, and above it", () => {
    expect(lendCheck(input({ wallet: null }))).toEqual({
      kind: "no-wallet",
      principal: 500_000_000n,
    });
    expect(lendCheck(input({ wallet: { principalBalance: null } })).kind).toBe(
      "checking",
    );
    expect(
      lendCheck(input({ wallet: { principalBalance: 499_999_999n } })),
    ).toEqual({
      kind: "exceeds-balance",
      principal: 500_000_000n,
      have: 499_999_999n,
    });
    expect(
      lendCheck(input({ wallet: { principalBalance: 500_000_000n } })).kind,
    ).toBe("ready");
  });
});

describe("address and DRep checks", () => {
  it("addressProblem", () => {
    expect(addressProblem(PAYEE, LOAN)).toBeNull();
    expect(addressProblem("", LOAN)).toMatch(/addr_test1/);
    expect(addressProblem(LOAN, LOAN)).toMatch(/contract/);
  });
});

describe("FUNDS-1: posting needs the ADA for the reserve, stake deposit and fee", () => {
  it("FUNDS-1: short of ADA is its own state; loading ADA is checking; enough is ready", () => {
    const w = (lovelace: bigint | null) =>
      input({ wallet: { principalBalance: 10n ** 12n, lovelace } });
    expect(lendCheck(w(5_999_999n))).toEqual({
      kind: "exceeds-ada",
      principal: 500_000_000n,
      need: 6_000_000n,
      have: 5_999_999n,
    });
    expect(lendCheck(w(null)).kind).toBe("checking");
    expect(lendCheck(w(6_000_000n)).kind).toBe("ready");
    expect(lendMessage(lendCheck(w(1_000_000n)), "tUSDC", 6, DAY)).toMatch(
      /^Not enough ADA: needs 6, you have 1/,
    );
  });
});

describe("the sentence under Post", () => {
  const all: LendCheck[] = [
    { kind: "paused" },
    { kind: "empty" },
    { kind: "invalid" },
    { kind: "below-min", min: 10_000_000n },
    { kind: "bad-until", earliest: NOW + 90 * DAY },
    { kind: "bad-address", field: "rewardsTo", why: "x" },
    { kind: "bad-address", field: "proceedsTo", why: "x" },
    { kind: "no-pool" },
    { kind: "checking", principal: 1n },
    { kind: "exceeds-balance", principal: 2n, have: 1_000_000n },
    { kind: "exceeds-ada", principal: 2n, need: 6_000_000n, have: 1n },
  ];
  it("explains every blocked state", () => {
    for (const c of all) expect(lendMessage(c, "tUSDC", 6, DAY)).toBeTruthy();
    expect(
      lendMessage(all[3] ?? all[0] ?? { kind: "empty" }, "tUSDC", 6, DAY),
    ).toBe("The smallest offer is 10 tUSDC.");
    expect(
      lendMessage(
        { kind: "bad-address", field: "proceedsTo", why: "bad" },
        "t",
        6,
        DAY,
      ),
    ).toBe("Send repayments to: bad");
  });
  it("says nothing when ready or when the wallet button does the talking", () => {
    expect(
      lendMessage(
        { kind: "ready", principal: 1n, end: { kind: "payBack" } },
        "t",
        6,
        DAY,
      ),
    ).toBeNull();
    expect(
      lendMessage({ kind: "no-wallet", principal: 1n }, "t", 6, DAY),
    ).toBeNull();
  });
  it("names the earliest date with the time on a devnet", () => {
    expect(
      lendMessage({ kind: "bad-until", earliest: NOW }, "t", 6, 60_000),
    ).toMatch(/11 Dec, 12:00 UTC/);
  });
  it("quotes the principal only once it parses", () => {
    expect(quotedPrincipal({ kind: "checking", principal: 7n })).toBe(7n);
    expect(quotedPrincipal({ kind: "invalid" })).toBeNull();
  });
});

describe("the disabled Post button says why, short (approved Lend design)", () => {
  const T = "tUSDC";
  const label = (
    c: LendCheck,
    amount: Parameters<typeof postBlockedLabel>[1] = null,
  ) => postBlockedLabel(c, amount, T, 6);
  it("acts when ready, and connects without a wallet", () => {
    expect(
      label({ kind: "ready", principal: 1n, end: { kind: "payBack" } }),
    ).toBeNull();
    expect(label({ kind: "no-wallet", principal: 1n })).toBeNull();
  });
  it("a pause wins over everything, then the amount's own problem", () => {
    expect(label({ kind: "paused" }, { kind: "empty" })).toBe(
      "New loans are paused",
    );
    expect(
      label(
        { kind: "bad-until", earliest: NOW },
        { kind: "above-max", max: 1_000_000n },
      ),
    ).toBe("Not enough tUSDC");
    expect(
      label(
        { kind: "no-wallet", principal: 1n },
        { kind: "below-min", min: 10_000_000n },
      ),
    ).toBe("Enter at least 10 tUSDC");
  });
  it("names every other blocked state", () => {
    expect(label({ kind: "empty" })).toBe("Enter an amount");
    expect(label({ kind: "invalid" })).toBe("Enter a number");
    expect(label({ kind: "below-min", min: 10_000_000n })).toBe(
      "Enter at least 10 tUSDC",
    );
    expect(label({ kind: "exceeds-balance", principal: 2n, have: 1n })).toBe(
      "Not enough tUSDC",
    );
    expect(label({ kind: "bad-until", earliest: NOW })).toBe(
      "Pick a later date",
    );
    expect(label({ kind: "bad-address", field: "rewardsTo", why: "x" })).toBe(
      "Check the payout address",
    );
    expect(label({ kind: "no-pool" })).toBe("Loading…");
    expect(label({ kind: "checking", principal: 1n })).toBe(
      "Checking your wallet…",
    );
  });
});
