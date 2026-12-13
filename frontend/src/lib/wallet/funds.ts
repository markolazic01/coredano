// What a wallet can spend, from its UTxOs.
import type { UTxO } from "@meshsdk/common";
import { pickCollateral } from "./types";

/** The ADA a token-carrying UTxO must keep (min-UTxO); it cannot be spent as collateral. */
export const TOKEN_UTXO_MIN_ADA = 1_500_000n;

export interface Funds {
  /** all lovelace minus the min-ADA held by token UTxOs */
  spendableLovelace: bigint;
  principal: bigint;
  /** a pure-ADA UTxO of 5 ADA or more exists */
  hasCollateral: boolean;
}

export function fundsOf(utxos: UTxO[], principalUnit: string): Funds {
  let spendable = 0n;
  let principal = 0n;
  for (const u of utxos) {
    let lovelace = 0n;
    let tokens = false;
    for (const a of u.output.amount) {
      if (a.unit === "lovelace") lovelace += BigInt(a.quantity);
      else {
        tokens = true;
        if (a.unit === principalUnit) principal += BigInt(a.quantity);
      }
    }
    const locked = tokens
      ? lovelace < TOKEN_UTXO_MIN_ADA
        ? lovelace
        : TOKEN_UTXO_MIN_ADA
      : 0n;
    spendable += lovelace - locked;
  }
  return {
    spendableLovelace: spendable,
    principal,
    hasCollateral: pickCollateral(utxos) !== undefined,
  };
}

/** How long the app waits for a wallet to list a transaction it just submitted (TX-8). */
export const WALLET_CATCH_UP_MS = 300_000;

export interface Awaited {
  txHash: string;
  /** after this the app stops waiting (the transaction dropped, or the wallet lists no change) */
  until: number;
}

/**
 * TX-8: the submitted transactions whose change the wallet does not list yet. While any is
 * left, its UTxO set may still hold the inputs that transaction spent, so its figures are stale.
 */
export function behind(
  utxos: UTxO[],
  awaited: Awaited[],
  now: number,
): Awaited[] {
  const seen = new Set(utxos.map((u) => u.input.txHash));
  return awaited.filter((a) => now < a.until && !seen.has(a.txHash));
}
