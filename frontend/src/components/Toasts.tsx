import { useEffect, useState } from "react";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { toasts, type Tracked } from "../lib/tx/machine";
import { explorerUrl } from "./TxSheet";

const TEXT: Record<Tracked["status"], (t: Tracked) => string> = {
  confirming: (t) => `${t.title}: sent. Usually 20–60 s.`,
  slow: (t) => `${t.title}: taking longer than usual. We'll let you know.`,
  unknown: (t) =>
    `${t.title}: we couldn't confirm it was sent. Checking the chain.`,
  done: (t) => t.doneText,
  dropped: (t) =>
    `${t.title} didn't go through. Nothing changed. You can try again.`,
};

/** Rise 12 px, max 2; a success leaves after 5 s unless hovered; problems stay (UX_SPEC.md section 8). */
export function Toasts() {
  const { state } = useTx();
  const list = toasts(state);
  if (list.length === 0) return null;
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <Toast key={t.txHash} t={t} />
      ))}
    </div>
  );
}

function Toast({ t }: { t: Tracked }) {
  const { dispatch } = useTx();
  const { env } = useDeps();
  const [hover, setHover] = useState(false);
  const dismiss = () => {
    dispatch({ type: "dismiss", txHash: t.txHash });
  };
  useEffect(() => {
    if (t.status !== "done" || hover) return;
    const id = setTimeout(() => {
      dispatch({ type: "dismiss", txHash: t.txHash });
    }, 5_000);
    return () => {
      clearTimeout(id);
    };
  }, [t.status, t.txHash, hover, dispatch]);
  const url = explorerUrl(env.network, t.txHash);
  return (
    <div
      className={`toast toast--${t.status}`}
      role="status"
      onMouseEnter={() => {
        setHover(true);
      }}
      onMouseLeave={() => {
        setHover(false);
      }}
    >
      <p>{TEXT[t.status](t)}</p>
      <p className="small">
        <code className="mono">{`${t.txHash.slice(0, 4)}…${t.txHash.slice(-4)}`}</code>
        {url && (
          <>
            {" · "}
            <a href={url} target="_blank" rel="noreferrer">
              View on explorer
            </a>
          </>
        )}
      </p>
      <button
        type="button"
        className="icon-btn"
        aria-label="Dismiss"
        onClick={dismiss}
      >
        ×
      </button>
    </div>
  );
}
