import {
  createContext,
  use,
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
  type TxEvent,
  type TxState,
} from "../lib/tx/machine";
import { describeTx, type TxAction } from "../lib/tx/summary";
import { useDeps } from "./deps";
import { useRefresh } from "./refresh";
import { useConfig } from "./useMarket";
import { useWallet } from "./wallet";

/** How long after its validity ends a transaction can still show up: a few blocks. */
const LAND_MARGIN_MS = 180_000;

interface TxApi {
  state: TxState;
  /** opens the sheet; `confirmed` skips straight to signing (the inline Cancel confirm is the review) */
  start: (action: TxAction, opts?: { confirmed?: boolean }) => void;
  sign: () => void;
  dispatch: (e: TxEvent) => void;
  /** position names with a transaction in flight (TX-2) */
  pending: ReadonlySet<string>;
}

const TxContext = createContext<TxApi | null>(null);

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

/** Review → sign → submit → track until indexed (UX_SPEC.md section 7). */
export function TxProvider({ children }: { children: ReactNode }) {
  const { api, builders, now, confirmPollMs } = useDeps();
  const { wallet } = useWallet();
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
      const cfg = config.data;
      dispatch({ type: "sign", flow });
      const track = (sent: Sent, status: TrackStatus): Tracked => {
        // QA-2 / QA-3: the done text and the toast use the built transaction's upper bound
        // (a Take's opened_at), not the time the sheet was opened.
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
    [wallet, config, builders, api, now, refresh],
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
          // The reducer hands out ids in order, so the opened flow is lastFlow + 1.
          queueMicrotask(() => {
            signFlow(flow, action);
          });
        }
      },
      sign: () => {
        const s = ref.current.sheet;
        if (s.kind !== "closed") signFlow(s.flow, s.action);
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

export function useTx(): TxApi {
  const tx = use(TxContext);
  if (!tx) throw new Error("useTx outside TxProvider");
  return tx;
}

/** Opens the sheet for `action`. */
export function useStartTx(): TxApi["start"] {
  return useTx().start;
}
