// The transaction context and its hook, apart from TxProvider (./tx.tsx): the sheet and
// toasts TxProvider renders read it, so keeping them in one module made an import cycle.
import { createContext, use } from "react";
import type { TxEvent, TxState } from "../lib/tx/machine";
import type { TxAction } from "../lib/tx/summary";
import type { FundsOk } from "../lib/wallet/needs";

export interface TxApi {
  state: TxState;
  /** opens the sheet; `confirmed` skips straight to signing (the inline Cancel confirm is the review) */
  start: (action: TxAction, opts?: { confirmed?: boolean }) => void;
  /** FUNDS-1: signing takes the proof `checkFunds` gives when the wallet holds enough for this action */
  sign: (ok: FundsOk) => void;
  dispatch: (e: TxEvent) => void;
  /** position names with a transaction in flight (TX-2) */
  pending: ReadonlySet<string>;
}

export const TxContext = createContext<TxApi | null>(null);

export function useTx(): TxApi {
  const tx = use(TxContext);
  if (!tx) throw new Error("useTx outside TxProvider");
  return tx;
}
