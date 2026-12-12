// The Lend form's states (machines.json, Lend form; FORM-2, FORM-3): one
// discriminated answer to "can this offer be posted, and if not, why".
import { formatUnits, parseUnits } from "./format";

export type LendCheck =
  | { kind: "no-terms" }
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "below-min"; min: bigint }
  | { kind: "bad-extra" }
  | { kind: "no-wallet"; principal: bigint }
  | { kind: "checking"; principal: bigint }
  | { kind: "exceeds-balance"; principal: bigint; have: bigint }
  | { kind: "no-stake-key"; principal: bigint }
  | { kind: "ready"; principal: bigint };

export interface LendInput {
  amountText: string;
  decimals: number;
  minPrincipal: bigint;
  termMs: number | null;
  extraPct: number;
  /** null: no wallet */
  wallet: {
    stakeAddress: string | undefined;
    principalBalance: bigint | null;
  } | null;
}

export function lendCheck(i: LendInput): LendCheck {
  if (i.termMs === null) return { kind: "no-terms" };
  if (i.amountText.trim() === "") return { kind: "empty" };
  const principal = parseUnits(i.amountText, i.decimals);
  if (principal === null) return { kind: "invalid" };
  if (principal < i.minPrincipal)
    return { kind: "below-min", min: i.minPrincipal };
  if (!Number.isFinite(i.extraPct) || i.extraPct < 0 || i.extraPct > 5)
    return { kind: "bad-extra" };
  if (i.wallet === null) return { kind: "no-wallet", principal };
  if (i.wallet.principalBalance === null)
    return { kind: "checking", principal };
  if (principal > i.wallet.principalBalance)
    return {
      kind: "exceeds-balance",
      principal,
      have: i.wallet.principalBalance,
    };
  if (i.wallet.stakeAddress === undefined)
    return { kind: "no-stake-key", principal };
  return { kind: "ready", principal };
}

/** The principal to quote the readout with, when the amount parses at all. */
export const quotedPrincipal = (c: LendCheck): bigint | null =>
  "principal" in c ? c.principal : null;

/** The sentence under the Post button for each form state; null when there is nothing to say. */
export function lendMessage(
  c: LendCheck,
  ticker: string,
  decimals: number,
): string | null {
  const tok = (n: bigint) => `${formatUnits(n, decimals)} ${ticker}`;
  switch (c.kind) {
    case "no-terms":
      return "No loan terms are available on this deployment.";
    case "empty":
      return "Enter an amount to lend.";
    case "invalid":
      return "Enter an amount, like 500.";
    case "below-min":
      return `The smallest offer is ${tok(c.min)}.`;
    case "bad-extra":
      return "Extra repayment is 0–5%.";
    case "checking":
      return "Checking your wallet…";
    case "exceeds-balance":
      return `You have ${tok(c.have)}. Lower the amount or get test funds.`;
    case "no-stake-key":
      return "Lending needs a wallet address with a stake key: the rewards go there.";
    case "no-wallet":
    case "ready":
      return null;
  }
}
