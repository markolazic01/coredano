// Demo wallet funding, pure so a rerun is a no-op (DEMO-2, DM-FND-*).
import type { Role } from "./wallets.js";

export type Step = "fund" | "collateral" | "faucet";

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

/** Per role (a 230 tUSDC borrow at 250% and $0.05 locks ~11.5k ADA; the buyer repays bought loans, UC9). */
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
