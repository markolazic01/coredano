import {
  createContext,
  use,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ErrorMessage } from "../components/ErrorMessage";
import { Modal } from "../components/Modal";
import { Toast } from "../components/Toast";
import { isIndexed, runTx, waitFor, type TxStage } from "../lib/tx/flow";
import { describeTx, type TxAction } from "../lib/tx/summary";
import { useDeps } from "./deps";
import { useRefresh } from "./refresh";
import { useApi } from "./useApi";
import { useWallet } from "./wallet";

type Notice = {
  state: "pending" | "confirmed" | "slow";
  txHash: string;
} | null;

const TxContext = createContext<((action: TxAction) => void) | null>(null);

const STAGE_TEXT: Record<TxStage, string> = {
  building: "Preparing the transaction…",
  signing: "Confirm in your wallet…",
  submitting: "Sending…",
};

/** Review → sign → submit → pending toast → refresh (TICKETS.md D5). */
export function TxProvider({ children }: { children: ReactNode }) {
  const { api, builders, now, env, confirmPollMs } = useDeps();
  const { wallet } = useWallet();
  const refresh = useRefresh();
  const config = useApi((a) => a.config(), "config");
  const [action, setAction] = useState<TxAction | null>(null);
  const [stage, setStage] = useState<TxStage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const start = useCallback((a: TxAction) => {
    setAction(a);
    setStage(null);
    setError(null);
  }, []);

  const close = useCallback(() => {
    setAction(null);
  }, []);

  async function sign(a: TxAction) {
    if (!wallet || config.state !== "ready") return;
    setError(null);
    try {
      const txHash = await runTx(
        a,
        { builders, api, wallet, config: config.data },
        setStage,
      );
      setAction(null);
      setNotice({ state: "pending", txHash });
      const ok = await waitFor(isIndexed(api, a, txHash), {
        intervalMs: confirmPollMs,
      });
      setNotice({ state: ok ? "confirmed" : "slow", txHash });
      refresh();
    } catch (e) {
      setError(e);
    } finally {
      setStage(null);
    }
  }

  const summary =
    action && config.state === "ready"
      ? describeTx(action, config.data, {
          now: now(),
          walletStake: wallet?.stakeAddress,
        })
      : null;
  const busy = stage !== null;

  return (
    <TxContext value={start}>
      {children}
      {action && (
        <Modal
          title={summary?.title ?? "Review"}
          onClose={busy ? () => undefined : close}
        >
          {summary ? (
            <dl className="rows">
              {summary.lines.map((l) => (
                <div key={l.label}>
                  <dt>{l.label}</dt>
                  <dd>{l.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="muted">Loading…</p>
          )}
          {!wallet && <p className="orange">Connect a wallet first.</p>}
          {stage && (
            <p role="status" className="muted">
              {STAGE_TEXT[stage]}
            </p>
          )}
          {error !== null && <ErrorMessage error={error} />}
          <div className="actions">
            <button
              type="button"
              className="secondary"
              onClick={close}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !wallet || !summary}
              onClick={() => {
                void sign(action);
              }}
            >
              Sign in wallet
            </button>
          </div>
        </Modal>
      )}
      {notice && (
        <Toast
          notice={notice}
          network={env.network}
          onClose={() => {
            setNotice(null);
          }}
        />
      )}
    </TxContext>
  );
}

/** Opens the review dialog for `action`. */
export function useStartTx(): (action: TxAction) => void {
  const start = use(TxContext);
  if (!start) throw new Error("useStartTx outside TxProvider");
  return useMemo(() => start, [start]);
}
