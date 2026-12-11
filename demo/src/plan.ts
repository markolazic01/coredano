// The demo setup's decisions, kept pure so a rerun is provably a no-op (DEMO-2): each
// step reads what the chain and the backend already hold and does only what is missing.

export type Step = "fund" | "collateral" | "faucet" | "delegate" | "seed";

/** What one wallet already has, as read before each run. */
export interface WalletState {
  lovelace: bigint;
  /** A small pure-ADA UTxO set apart as script collateral. */
  hasCollateralUtxo: boolean;
  usdc: bigint;
  /** Lenders only: the stake key is registered and delegated to a pool. */
  delegated: boolean;
  /** Lenders only: terms (ms) of the lender's open offers on the market. */
  openTerms: number[];
}

export interface WalletTargets {
  lender: boolean;
  lovelace: bigint;
  usdc: bigint;
  terms: number[];
}

export interface Plan {
  todo: Step[];
  /** Offer terms still to seed, for a lender. */
  seedTerms: number[];
}

/** The steps a wallet still needs, in order; an empty plan means the wallet is ready. */
export function planWallet(state: WalletState, target: WalletTargets): Plan {
  const todo: Step[] = [];
  if (state.lovelace < target.lovelace) todo.push("fund");
  if (!state.hasCollateralUtxo) todo.push("collateral");
  if (state.usdc < target.usdc) todo.push("faucet");
  const seedTerms = target.lender ? missingTerms(state.openTerms, target.terms) : [];
  if (target.lender && !state.delegated) todo.push("delegate");
  if (seedTerms.length > 0) todo.push("seed");
  return { todo, seedTerms };
}

/** Each wanted term once: a term with an open offer is not seeded again. */
export function missingTerms(open: number[], wanted: number[]): number[] {
  const have = new Set(open);
  return [...new Set(wanted)].filter((t) => !have.has(t));
}

/** What the backend said while the setup waited for an ADA price (DEMO-3). */
export type PriceProbe =
  | { kind: "unreachable" }
  | { kind: "error"; status: number; code: string | null }
  | { kind: "no_price" }
  | { kind: "price"; usd: number };

/** Reads one GET /api/config answer (null: the backend did not answer). */
export function probePrice(status: number | null, body: unknown): PriceProbe {
  if (status === null) return { kind: "unreachable" };
  const json = (body ?? {}) as { adaUsd?: unknown; error?: { code?: unknown } };
  if (status !== 200) {
    const code = typeof json.error?.code === "string" ? json.error.code : null;
    return { kind: "error", status, code };
  }
  return typeof json.adaUsd === "number"
    ? { kind: "price", usd: json.adaUsd }
    : { kind: "no_price" };
}

/** Why there is no price after waiting: the last thing the backend said, in plain words. */
export function priceFailure(last: PriceProbe): string {
  switch (last.kind) {
    case "unreachable":
      return "the backend did not answer on /api/config: see demo/.run/backend.log";
    case "error":
      return last.code === "not_deployed"
        ? "the backend has no deployment file: did the deploy step fail?"
        : `the backend answered ${String(last.status)} ${last.code ?? ""}`.trim();
    case "no_price":
      return "the backend has no ADA price: it needs internet access on its first run";
    case "price":
      return "the backend has a price";
  }
}
