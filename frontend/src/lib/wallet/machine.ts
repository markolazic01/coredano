// Wallet connection as one reducer (machines.json, Wallet connection). Every
// attempt carries an id, so an answer that arrives after the user closed the
// picker or picked another wallet changes nothing (WAL-4).
import type { ConnectedWallet, WalletAdapter } from "./types";

/** Something wrong with a connected wallet, found on focus or before a build. */
export type WalletIssue = "wrong-network" | "locked" | "account-changed";

export type WalletMachine =
  | { kind: "disconnected" }
  /** a reload found a wallet id from last time; reconnecting without a prompt (TX-5) */
  | { kind: "restoring"; attempt: number }
  | { kind: "discovering"; attempt: number }
  | { kind: "listed"; adapters: WalletAdapter[] }
  | { kind: "none-found" }
  /** the wallet code itself failed to load: not the same as "none installed" (WAL-3) */
  | { kind: "load-failed"; error: unknown }
  | {
      kind: "connecting";
      adapters: WalletAdapter[];
      id: string;
      attempt: number;
    }
  | { kind: "connect-error"; adapters: WalletAdapter[]; error: unknown }
  | { kind: "connected"; wallet: ConnectedWallet; issue: WalletIssue | null };

export type WalletEvent =
  | { type: "open"; attempt: number }
  | { type: "listed"; attempt: number; adapters: WalletAdapter[] }
  | { type: "list-failed"; attempt: number; error: unknown }
  | { type: "pick"; attempt: number; id: string }
  | { type: "connected"; attempt: number; wallet: ConnectedWallet }
  | { type: "connect-failed"; attempt: number; error: unknown }
  | { type: "restore"; attempt: number }
  | { type: "restore-failed"; attempt: number }
  /** closing the picker drops any attempt and its error (WAL-4, WAL-5) */
  | { type: "close" }
  | { type: "disconnect" }
  | { type: "issue"; issue: WalletIssue | null };

export const CONNECT_TIMEOUT_MS = 60_000;

/** Only a connect or a restore in flight can end in "connected". */
const connectAttempt = (s: WalletMachine): number | null =>
  s.kind === "connecting" || s.kind === "restoring" ? s.attempt : null;

export function walletReducer(s: WalletMachine, e: WalletEvent): WalletMachine {
  switch (e.type) {
    case "open":
      return s.kind === "connected"
        ? s
        : { kind: "discovering", attempt: e.attempt };
    case "restore":
      return s.kind === "disconnected"
        ? { kind: "restoring", attempt: e.attempt }
        : s;
    case "close":
      return s.kind === "connected" ? s : { kind: "disconnected" };
    case "disconnect":
      return { kind: "disconnected" };
    case "issue":
      return s.kind === "connected" ? { ...s, issue: e.issue } : s;
    case "listed":
      if (s.kind !== "discovering" || s.attempt !== e.attempt) return s;
      return e.adapters.length === 0
        ? { kind: "none-found" }
        : { kind: "listed", adapters: e.adapters };
    case "list-failed":
      if (s.kind !== "discovering" || s.attempt !== e.attempt) return s;
      return { kind: "load-failed", error: e.error };
    case "pick":
      if (s.kind !== "listed" && s.kind !== "connect-error") return s;
      return {
        kind: "connecting",
        adapters: s.adapters,
        id: e.id,
        attempt: e.attempt,
      };
    case "connected":
      if (connectAttempt(s) !== e.attempt) return s;
      return { kind: "connected", wallet: e.wallet, issue: null };
    case "connect-failed":
      if (s.kind !== "connecting" || s.attempt !== e.attempt) return s;
      return { kind: "connect-error", adapters: s.adapters, error: e.error };
    case "restore-failed":
      if (s.kind !== "restoring" || s.attempt !== e.attempt) return s;
      return { kind: "disconnected" };
  }
}

/** The picker is open in every state but these two. */
export const pickerOpen = (s: WalletMachine): boolean =>
  s.kind !== "disconnected" && s.kind !== "connected" && s.kind !== "restoring";
