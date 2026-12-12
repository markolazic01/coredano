// The Lend form's states (spec/v1.md 3 and 7, Lend; SM-C03 as the app sees
// it): one discriminated answer to "can this offer be posted, and if not, why".
import { amountBlockedLabel, type AmountProblem } from "./amountInput";
import type { EndOfTerm } from "./api/schemas";
import { formatUnits, formatWhen, parseUnits } from "./format";

/** The end-of-term choice before its date is parsed. */
export type EndChoice = "payBack" | "keepLending" | "renewable";

export type LendCheck =
  | { kind: "paused" }
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "below-min"; min: bigint }
  | { kind: "bad-until"; earliest: number }
  | { kind: "bad-address"; field: "rewardsTo" | "proceedsTo"; why: string }
  | { kind: "no-pool" }
  | { kind: "no-wallet"; principal: bigint }
  | { kind: "checking"; principal: bigint }
  | { kind: "exceeds-balance"; principal: bigint; have: bigint }
  | { kind: "ready"; principal: bigint; end: EndOfTerm };

export interface LendInput {
  paused: boolean;
  amountText: string;
  decimals: number;
  minPrincipal: bigint;
  termMs: number;
  now: number;
  end: EndChoice;
  /** Keep lending: the last moment a repayment reposts (null: not picked) */
  until: number | null;
  rewardsTo: string;
  proceedsTo: string;
  pool: string | null;
  /** the loan script's address: never a payout address (SM-C03) */
  loanAddress: string;
  /** null: no wallet */
  wallet: { principalBalance: bigint | null } | null;
}

const BECH32 = "[qpzry9x8gf2tvdw0s3jn54khce6mua7l]";
const TEST_ADDRESS = new RegExp(`^addr_test1${BECH32}{50,}$`);

/** Why an address typed by a person cannot be paid; null when it looks payable. */
export function addressProblem(
  text: string,
  loanAddress: string,
): string | null {
  const a = text.trim();
  if (!TEST_ADDRESS.test(a))
    return "Enter a test-network address (addr_test1…).";
  if (a === loanAddress)
    return "That is the YieldLoan contract; pick a wallet address.";
  return null;
}

/** The earliest `until` that makes Keep lending differ from Pay back: one term from now. */
export const earliestUntil = (now: number, termMs: number): number =>
  now + termMs;

export function lendCheck(i: LendInput): LendCheck {
  if (i.paused) return { kind: "paused" };
  if (i.amountText.trim() === "") return { kind: "empty" };
  const principal = parseUnits(i.amountText, i.decimals);
  if (principal === null) return { kind: "invalid" };
  if (principal < i.minPrincipal)
    return { kind: "below-min", min: i.minPrincipal };
  let end: EndOfTerm;
  if (i.end === "keepLending") {
    const earliest = earliestUntil(i.now, i.termMs);
    if (i.until === null || i.until < earliest)
      return { kind: "bad-until", earliest };
    end = { kind: "keepLending", until: i.until };
  } else end = { kind: i.end };
  for (const field of ["rewardsTo", "proceedsTo"] as const) {
    if (i[field].trim() === "") continue;
    const why = addressProblem(i[field], i.loanAddress);
    if (why) return { kind: "bad-address", field, why };
  }
  if (i.pool === null) return { kind: "no-pool" };
  if (i.wallet === null) return { kind: "no-wallet", principal };
  if (i.wallet.principalBalance === null)
    return { kind: "checking", principal };
  if (principal > i.wallet.principalBalance)
    return {
      kind: "exceeds-balance",
      principal,
      have: i.wallet.principalBalance,
    };
  return { kind: "ready", principal, end };
}

/** The principal to quote the readout with, when the amount parses at all. */
export const quotedPrincipal = (c: LendCheck): bigint | null =>
  "principal" in c ? c.principal : null;

/** The sentence under the Post button for each form state; null when there is nothing to say. */
export function lendMessage(
  c: LendCheck,
  ticker: string,
  decimals: number,
  dayMs: number,
): string | null {
  const tok = (n: bigint) => `${formatUnits(n, decimals)} ${ticker}`;
  switch (c.kind) {
    case "paused":
      return "New loans are paused. Existing loans are not affected.";
    case "empty":
      return "Enter an amount to lend.";
    case "invalid":
      return "Enter an amount, like 500.";
    case "below-min":
      return `The smallest offer is ${tok(c.min)}.`;
    case "bad-until":
      return `Keep lending needs a date after ${formatWhen(c.earliest, dayMs)} (at least one term away).`;
    case "bad-address":
      return `${c.field === "rewardsTo" ? "Send rewards to" : "Send repayments to"}: ${c.why}`;
    case "no-pool":
      return "Still loading. Try again in a moment.";
    case "checking":
      return "Checking your wallet…";
    case "exceeds-balance":
      return `You have ${tok(c.have)}. Lower the amount or get test funds.`;
    case "no-wallet":
    case "ready":
      return null;
  }
}

/**
 * The disabled Post button's label: the reason, short (the approved Lend design: "Not enough
 * tUSDC"). The amount's own problem (from the amount field) wins after a pause; null when the
 * button can act (ready, or no wallet: it connects one).
 */
export function postBlockedLabel(
  c: LendCheck,
  amount: AmountProblem | null,
  ticker: string,
  decimals: number,
): string | null {
  if (c.kind === "paused") return "New loans are paused";
  if (amount) return amountBlockedLabel(amount, decimals, ticker);
  switch (c.kind) {
    case "empty":
      return amountBlockedLabel({ kind: "empty" }, decimals, ticker);
    case "invalid":
      return amountBlockedLabel({ kind: "invalid" }, decimals, ticker);
    case "below-min":
      return amountBlockedLabel(c, decimals, ticker);
    case "exceeds-balance":
      return `Not enough ${ticker}`;
    case "bad-until":
      return "Pick a later date";
    case "bad-address":
      return "Check the payout address";
    case "no-pool":
      return "Loading…";
    case "checking":
      return "Checking your wallet…";
    case "no-wallet":
    case "ready":
      return null;
  }
}
