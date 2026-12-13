import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import { TxSheet } from "../components/TxSheet";
import { Toasts } from "../components/Toasts";
import { WalletPicker } from "../components/WalletButton";
import type { AppConfig } from "../lib/api/schemas";
import { classifyFailure, SubmitOutcomeUnknown } from "../lib/errors";
import { WalletError, type WalletErrorCode } from "../lib/wallet/types";
import { FlowAbandoned, isIndexed, runTx, type Sent } from "../lib/tx/flow";
import {
  initialTxState,
  isLive,
  nextStatus,
  pendingNames,
  positionNameOf,
  trackedStore,
  txReducer,
  type TrackStatus,
  type Tracked,
} from "../lib/tx/machine";
import { describeTx, type TxAction } from "../lib/tx/summary";
import { useDeps } from "./deps";
import { useRefresh } from "./refresh";
import { useConfig } from "./useMarket";
import { TxContext, type TxApi } from "./txContext";
import { checkFunds, type FundsOk } from "../lib/wallet/needs";
import { useWallet } from "./wallet";

const LAND_MARGIN_MS = 180_000;

/** After this a transaction can no longer land: its validity end (or the widest one Settings allows), plus a few blocks. */
export function deadlineFor(
  config: AppConfig,
  submittedAt: number,
  validTo: number | null,
): number {
  return (
    (validTo ?? submittedAt + config.settings.maxValidityMs) + LAND_MARGIN_MS
  );
}

/** Wallet errors that a retry cannot fix until the wallet changes back. */
const WALLET_ISSUES = new Set<WalletErrorCode>([
  "account-changed",
  "wrong-network",
  "locked",
]);

/** Review → sign → submit → track until indexed. */
export function TxProvider({ children }: { children: ReactNode }) {
  const { api, builders, now, confirmPollMs } = useDeps();
  const { wallet, awaitTx, funds, recheck } = useWallet();
  const refresh = useRefresh();
  const config = useConfig();
  const [state, dispatch] = useReducer(txReducer, initialTxState, (s) => ({
    ...s,
    tracked: trackedStore.load(sessionStorage),
  }));
  const ref = useRef(state);
  useEffect(() => {
    ref.current = state;
    trackedStore.save(sessionStorage, state.tracked);
  }, [state]);

  const signFlow = useCallback(
    (flow: number, action: TxAction) => {
      if (!wallet || config.state !== "ready") return;
      // FUNDS-1: nothing is signed while the wallet is short, or its balances are still loading.
      if (checkFunds(action, funds).kind !== "ok") return;
      const cfg = config.data;
      dispatch({ type: "sign", flow });
      const track = (sent: Sent, status: TrackStatus): Tracked => {
        // QA-2 / QA-3: the done text and toast use the built transaction's upper bound, not the open time.
        const summary = describeTx(action, cfg, {
          now: now(),
          address: wallet.address,
          validTo: sent.validTo,
        });
        const at = now();
        return {
          txHash: sent.txHash,
          kind: action.kind,
          name: sent.positionId || positionNameOf(action),
          title: summary.title,
          doneText: summary.doneText,
          doneRows: summary.doneRows,
          submittedAt: at,
          deadline: deadlineFor(cfg, at, sent.validTo),
          status,
          dismissed: false,
          ...(action.kind === "transfer"
            ? { unit: action.unit, from: wallet.address }
            : {}),
        };
      };
      runTx(
        action,
        { builders, api, wallet },
        {
          onStep: (step) => {
            dispatch({ type: "step", flow, step });
          },
          alive: () => {
            const s = ref.current.sheet;
            return s.kind !== "closed" && s.flow === flow;
          },
        },
      ).then(
        (sent) => {
          awaitTx(sent.txHash);
          dispatch({
            type: "submitted",
            flow,
            tracked: track(sent, "confirming"),
          });
        },
        (error: unknown) => {
          if (error instanceof FlowAbandoned) return;
          const kind = classifyFailure(error);
          if (
            kind === "unknown" &&
            error instanceof SubmitOutcomeUnknown &&
            error.txHash
          ) {
            dispatch({
              type: "outcome-unknown",
              flow,
              tracked: track(
                {
                  txHash: error.txHash,
                  positionId:
                    error.built?.positionId ?? positionNameOf(action) ?? "",
                  validTo: error.built?.validTo ?? null,
                },
                "unknown",
              ),
            });
            return;
          }
          // WAL-LAB-5/6: a Try again cannot work until the wallet is back; the review says why.
          if (error instanceof WalletError && WALLET_ISSUES.has(error.code)) {
            recheck();
            dispatch({ type: "failed", flow, error, kind: "wallet" });
            return;
          }
          dispatch({
            type: "failed",
            flow,
            error,
            kind: kind === "unknown" ? "error" : kind,
          });
          // FORM-1, LOAN-2: the book or the loan changed under us; show what is there now.
          if (kind === "taken") refresh();
        },
      );
    },
    [wallet, funds, config, builders, api, now, refresh, awaitTx, recheck],
  );

  // Track every live transaction until indexed, dropped or past its deadline (TX-4, LC-10).
  const liveKey = state.tracked
    .filter((t) => isLive(t.status))
    .map((t) => t.txHash)
    .join(",");
  useEffect(() => {
    if (liveKey === "") return;
    let live = true;
    const tick = async () => {
      for (const t of ref.current.tracked.filter((x) => isLive(x.status))) {
        const [indexed, onChain] = await Promise.all([
          isIndexed(api, t)().catch(() => false),
          api.chainTx(t.txHash).catch(() => false),
        ]);
        if (!live) return;
        const status = nextStatus(t, { indexed, onChain }, now());
        if (status !== t.status) {
          dispatch({ type: "status", txHash: t.txHash, status });
          if (status === "done") refresh();
        }
      }
    };
    void tick();
    const id = setInterval(() => void tick(), confirmPollMs);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [liveKey, api, now, confirmPollMs, refresh]);

  const value = useMemo<TxApi>(
    () => ({
      state,
      dispatch,
      pending: pendingNames(state),
      start: (action, opts = {}) => {
        dispatch({ type: "open", action });
        if (opts.confirmed) {
          const flow = ref.current.lastFlow + 1;
          queueMicrotask(() => {
            signFlow(flow, action);
          });
        }
      },
      sign: (ok: FundsOk) => {
        const s = ref.current.sheet;
        if (s.kind !== "closed" && ok.action === s.action)
          signFlow(s.flow, s.action);
      },
    }),
    [state, signFlow],
  );

  return (
    <TxContext value={value}>
      {children}
      <TxSheet />
      <WalletPicker />
      <Toasts />
    </TxContext>
  );
}
