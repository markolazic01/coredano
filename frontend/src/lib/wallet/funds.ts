// What a wallet can spend, from its UTxOs (UX_SPEC.md section 5, Fillable 2–3).
import type { UTxO } from "@meshsdk/common";
import { pickCollateral } from "./types";

/** The ADA a token-carrying UTxO must keep (min-UTxO); it cannot be spent as collateral. */
export const TOKEN_UTXO_MIN_ADA = 1_500_000n;

export interface Funds {
  /** all lovelace minus the min-ADA held by token UTxOs */
  spendableLovelace: bigint;
  /** units of the principal token */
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
