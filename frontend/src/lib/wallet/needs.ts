// FUNDS-1: what every action needs from the wallet, per asset, and the one check every entry
// point (offer book, position buttons, Lend form, Portfolio, the sheet, signFlow) goes through.
import type { TxAction } from "../tx/summary";
import { TOKEN_UTXO_MIN_ADA, type Funds } from "./funds";

/** Take: fee (~0.5) + min-UTxO for the received tUSDC and the borrower token (~1.5). */
export const NETWORK_COSTS_LOVELACE = 2_000_000n;
/** One transaction fee, rounded up (Preview fees are ~0.2–0.6 ADA). */
export const FEE_LOVELACE = 1_000_000n;
/** Post offer: the ADA reserve kept at the position. */
export const OFFER_RESERVE_LOVELACE = 3_000_000n;
/** Post offer: the stake key deposit (back on close). */
export const STAKE_DEPOSIT_LOVELACE = 2_000_000n;

/** The wallet's balances as the app reads them (app/useApi Loadable, restated: lib does not import app). */
export type FundsState =
  { state: "loading" } | { state: "error" } | { state: "ready"; data: Funds };

export interface Need {
  lovelace: bigint;
  principal: bigint;
  /** a pure-ADA UTxO of 5 ADA or more must exist */
  collateralUtxo: boolean;
}

/** Post offer: the principal, the reserve, the stake deposit and a fee (the Lend form reads it too). */
export const createNeed = (principal: bigint): Need => ({
  lovelace: OFFER_RESERVE_LOVELACE + STAKE_DEPOSIT_LOVELACE + FEE_LOVELACE,
  principal,
  collateralUtxo: false,
});

/** null: the amount is not known yet (a take without a fresh quote). */
export function needOf(action: TxAction): Need | null {
  switch (action.kind) {
    case "take":
      return action.offer.quote === null
        ? null
        : {
            lovelace:
              action.offer.quote.collateralLovelace + NETWORK_COSTS_LOVELACE,
            principal: 0n,
            collateralUtxo: true,
          };
    case "create":
      return createNeed(action.terms.principalAmount);
    case "repay":
      return {
        lovelace: FEE_LOVELACE,
        principal: action.position.terms.principalAmount,
        collateralUtxo: false,
      };
    case "transfer":
      // the side token leaves in its own output, which must carry min-ADA
      return {
        lovelace: FEE_LOVELACE + TOKEN_UTXO_MIN_ADA,
        principal: 0n,
        collateralUtxo: false,
      };
    case "claim":
    case "giveNotice":
    case "setPayouts":
    case "close":
    case "withdraw":
      return { lovelace: FEE_LOVELACE, principal: 0n, collateralUtxo: false };
  }
}

export type Asset = "ada" | "principal";

export interface Short {
  asset: Asset;
  need: bigint;
  have: bigint;
}

declare const fundsOkBrand: unique symbol;
/** Proof the wallet holds enough of every asset for `action`; only `checkFunds` makes one. */
export interface FundsOk {
  readonly [fundsOkBrand]: true;
  readonly action: TxAction;
}

export type FundsCheck =
  | { kind: "ok"; ok: FundsOk }
  | { kind: "no-wallet" }
  /** balances loading, or the wallet has not listed our last transaction yet (TX-8) */
  | { kind: "checking" }
  | { kind: "error" }
  | { kind: "no-quote" }
  | { kind: "short"; shorts: Short[]; need: Need }
  | { kind: "no-collateral" };

export function checkFunds(
  action: TxAction,
  funds: FundsState | null,
): FundsCheck {
  if (funds === null) return { kind: "no-wallet" };
  if (funds.state === "loading") return { kind: "checking" };
  if (funds.state === "error") return { kind: "error" };
  const need = needOf(action);
  if (need === null) return { kind: "no-quote" };
  return checkHoldings(action, need, funds.data);
}

export function checkHoldings(
  action: TxAction,
  need: Need,
  have: Funds,
): FundsCheck {
  const shorts: Short[] = [];
  if (have.spendableLovelace < need.lovelace)
    shorts.push({
      asset: "ada",
      need: need.lovelace,
      have: have.spendableLovelace,
    });
  if (have.principal < need.principal)
    shorts.push({
      asset: "principal",
      need: need.principal,
      have: have.principal,
    });
  if (shorts.length > 0) return { kind: "short", shorts, need };
  if (need.collateralUtxo && !have.hasCollateral)
    return { kind: "no-collateral" };
  return { kind: "ok", ok: { action } as FundsOk };
}

export interface Units {
  ticker: string;
  decimals: number;
}

const whole = (n: bigint, decimals: number, up: boolean): string => {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const base = 10n ** BigInt(decimals);
  // needs and shortfalls round up, holdings down: the reason never understates the gap
  const w = up ? (a + base - 1n) / base : a / base;
  return `${neg ? "−" : ""}${w.toLocaleString("en-US")}`;
};

export const assetName = (a: Asset, u: Units): string =>
  a === "ada" ? "ADA" : u.ticker;

/** "9,724" style whole figures for one asset; `up` for needs and shortfalls, down for holdings. */
export const figure = (a: Asset, n: bigint, u: Units, up = true): string =>
  whole(n, a === "ada" ? 6 : u.decimals, up || n < 0n);

/** Why the action cannot be signed, naming each short asset; null when it can (or no wallet: the button connects one). */
export function fundsReason(c: FundsCheck, u: Units): string | null {
  switch (c.kind) {
    case "ok":
    case "no-wallet":
      return null;
    case "checking":
      return "Checking your wallet…";
    case "error":
      return "Couldn't read your wallet. Try again.";
    case "no-quote":
      return "Price updating. Try again in a minute.";
    case "no-collateral":
      return "Add a 5 ADA collateral UTxO to your wallet.";
    case "short":
      return c.shorts
        .map(
          (s) =>
            `Not enough ${assetName(s.asset, u)}: needs ${figure(s.asset, s.need, u)}, you have ${figure(s.asset, s.have, u, false)}`,
        )
        .join(". ");
  }
}
