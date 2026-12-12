// The demo wallets' funding, kept pure so a rerun is provably a no-op (DEMO-2, DM-FND-*):
// each step reads what the chain already holds and does only what is missing. Positions are
// seeded by story.ts; this file only makes sure every wallet can pay for its part.
import type { Role } from "./wallets.js";

export type Step = "fund" | "collateral" | "faucet";

/** What one wallet already has, as read before each run. */
export interface WalletState {
  lovelace: bigint;
  /** A small pure-ADA UTxO set apart as script collateral. */
  hasCollateralUtxo: boolean;
  usdc: bigint;
}

export interface WalletTargets {
  lovelace: bigint;
  usdc: bigint;
}

const ADA = 1_000_000n;
const USDC = 1_000_000n;

/**
 * Per role: borrowers lock thousands of ADA as collateral (230 tUSDC at 250% and $0.05 would
 * be ~11.5k ADA); lenders post the principal; the buyer receives tokens and payouts, and
 * repays a loan whose borrower side it bought (UC9), so it holds some tUSDC and ADA too.
 */
export const TARGETS: Record<Role, WalletTargets> = {
  borrower: { lovelace: 200_000n * ADA, usdc: 1_000n * USDC },
  lender: { lovelace: 20_000n * ADA, usdc: 5_000n * USDC },
  buyer: { lovelace: 20_000n * ADA, usdc: 500n * USDC },
};

/** Top-up of a single call; half of it counts as funded (seeded loans lock some ADA). */
export const topupAmount = (t: WalletTargets): bigint => (2n * t.lovelace) / ADA;
export const fundedAt = (t: WalletTargets): WalletTargets => ({
  lovelace: t.lovelace / 2n,
  usdc: t.usdc / 2n,
});

/** The steps a wallet still needs, in order; an empty plan means the wallet is ready. */
export function planWallet(state: WalletState, target: WalletTargets): Step[] {
  const todo: Step[] = [];
  if (state.lovelace < target.lovelace) todo.push("fund");
  if (!state.hasCollateralUtxo) todo.push("collateral");
  if (state.usdc < target.usdc) todo.push("faucet");
  return todo;
}
