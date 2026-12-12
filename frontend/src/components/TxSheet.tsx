import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import type { AppConfig, OfferRow } from "../lib/api/schemas";
import type { Network } from "../lib/env";
import { formatDate, formatWhole } from "../lib/format";
import { repayIcs } from "../lib/ics";
import {
  positionNameOf,
  type FlowStep,
  type Sheet as SheetState,
  type Tracked,
} from "../lib/tx/machine";
import { describeTx, type TxAction, type TxSummary } from "../lib/tx/summary";
import { DRepPicker } from "./DRepPicker";
import { ErrorMessage } from "./ErrorMessage";
import { Sheet } from "./Sheet";
import { Skeleton } from "./ui";

export function explorerUrl(network: Network, txHash: string): string | null {
  return network === "devnet"
    ? null
    : `https://${network}.cardanoscan.io/transaction/${txHash}`;
}

/** The fill / repay / claim / cancel sheet and its stepper (UX_SPEC.md section 7). */
export function TxSheet() {
  const { state, dispatch } = useTx();
  const sheet = state.sheet;
  if (sheet.kind === "closed") return null;
  return (
    <OpenSheet
      sheet={sheet}
      close={() => {
        dispatch({ type: "close" });
      }}
    />
  );
}

function OpenSheet({
  sheet,
  close,
}: {
  sheet: Exclude<SheetState, { kind: "closed" }>;
  close: () => void;
}) {
  const config = useConfig();
  const { now } = useDeps();
  const { wallet } = useWallet();
  const summary =
    config.state === "ready"
      ? describeTx(sheet.action, config.data, {
          now: now(),
          address: wallet?.address ?? null,
        })
      : null;
  return (
    <Sheet title={summary?.title ?? "Review"} onClose={close}>
      {config.state === "error" ? (
        <ErrorMessage error={config.error} retry={config.retry} />
      ) : config.state === "loading" || !summary ? (
        <Skeleton lines={5} />
      ) : (
        <SheetBody
          sheet={sheet}
          summary={summary}
          config={config.data}
          close={close}
        />
      )}
    </Sheet>
  );
}

function SheetBody({
  sheet,
  summary,
  config,
  close,
}: {
  sheet: Exclude<SheetState, { kind: "closed" }>;
  summary: TxSummary;
  config: AppConfig;
  close: () => void;
}) {
  const { state, sign, start } = useTx();
  switch (sheet.kind) {
    case "review":
      return (
        <Review
          action={sheet.action}
          summary={summary}
          config={config}
          close={close}
        />
      );
    case "working":
      return (
        <>
          <Stepper step={sheet.step} summary={summary} />
          <p className="well muted">
            If you decline in your wallet, nothing is sent.
          </p>
          <button type="button" className="btn btn-quiet" onClick={close}>
            Stop waiting
          </button>
        </>
      );
    case "declined":
      return (
        <Ending
          tone="neutral"
          text="You declined in your wallet. Nothing was sent."
        >
          <button type="button" className="btn btn-primary" onClick={sign}>
            Try again
          </button>
        </Ending>
      );
    case "taken":
      return (
        <Ending
          tone="warn"
          text={
            sheet.action.kind === "take"
              ? "This offer was taken by someone else. Refresh and pick another."
              : sheet.action.kind === "create"
                ? "Your wallet's coins changed meanwhile. Try again."
                : "This position changed in another tab or wallet. Refresh to see it now."
          }
        >
          <button type="button" className="btn btn-primary" onClick={close}>
            {sheet.action.kind === "take" ? "Back to offers" : "Close"}
          </button>
        </Ending>
      );
    case "error":
      return (
        <>
          <ErrorMessage error={sheet.error} />
          <button type="button" className="btn btn-primary" onClick={sign}>
            Try again
          </button>
        </>
      );
    case "tracking": {
      const t = state.tracked.find((x) => x.txHash === sheet.txHash);
      if (!t) return null;
      return (
        <Tracking
          t={t}
          summary={summary}
          action={sheet.action}
          close={close}
          retry={() => {
            start(sheet.action);
          }}
        />
      );
    }
  }
}

const STEPS: FlowStep[] = ["building", "signing", "submitting"];

/** dot → ring → check; the current step is a live region (UX_SPEC.md section 10). */
export function Stepper({
  step,
  summary,
  txHash,
}: {
  step: FlowStep | "confirming";
  summary: TxSummary;
  txHash?: string;
}) {
  const at = step === "confirming" ? 3 : STEPS.indexOf(step);
  const labels = [
    "Building your transaction…",
    summary.walletHint,
    "Sending to Cardano…",
    "Confirming. Usually 20–60 s.",
  ];
  return (
    // A live region around the list: an <ol> itself cannot take role="status" (axe: aria-allowed-role).
    <div role="status" aria-live="polite">
      <ol className="stepper">
        {labels.map((label, i) => (
          <li
            key={label}
            className={i < at ? "done" : i === at ? "current" : "todo"}
            aria-current={i === at ? "step" : undefined}
          >
            <span
              className={`step-mark${i === at && i === 1 ? " breathe" : ""}`}
              aria-hidden="true"
            >
              {i < at ? "✓" : ""}
            </span>
            {/* "…" only while a step runs: a finished or queued step is not in progress. */}
            <span>
              {i !== at && label.endsWith("…") ? label.slice(0, -1) : label}
            </span>
            {i === 3 && i === at && txHash && <TxHashLine txHash={txHash} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

function TxHashLine({ txHash }: { txHash: string }) {
  const { env } = useDeps();
  const url = explorerUrl(env.network, txHash);
  const [copied, setCopied] = useState(false);
  return (
    <span className="hash-line">
      <code className="mono">{`${txHash.slice(0, 4)}…${txHash.slice(-4)}`}</code>
      <button
        type="button"
        className="btn-link"
        onClick={() => {
          void navigator.clipboard.writeText(txHash).then(() => {
            setCopied(true);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      {url && (
        <a href={url} target="_blank" rel="noreferrer">
          View on explorer
        </a>
      )}
    </span>
  );
}

function Ending({
  tone,
  text,
  children,
}: {
  tone: "neutral" | "warn";
  text: string;
  children: ReactNode;
}) {
  return (
    <div className="ending">
      <p
        className={`well${tone === "warn" ? " well--warn" : ""}`}
        role="status"
      >
        {text}
      </p>
      <div className="row-actions">{children}</div>
    </div>
  );
}

function Tracking({
  t,
  summary,
  action,
  close,
  retry,
}: {
  t: Tracked;
  summary: TxSummary;
  action: TxAction;
  close: () => void;
  retry: () => void;
}) {
  switch (t.status) {
    case "confirming":
      return <Stepper step="confirming" summary={summary} txHash={t.txHash} />;
    case "slow":
      return (
        <>
          <Stepper step="confirming" summary={summary} txHash={t.txHash} />
          <Ending
            tone="neutral"
            text="Taking longer than usual. Safe to close. We'll let you know."
          >
            <button type="button" className="btn btn-secondary" onClick={close}>
              Close
            </button>
          </Ending>
        </>
      );
    case "unknown":
      return (
        <>
          <Stepper step="confirming" summary={summary} txHash={t.txHash} />
          <Ending
            tone="warn"
            text="We couldn't confirm it was sent. We're checking the chain; signing again stays off until we know."
          >
            <button type="button" className="btn btn-secondary" onClick={close}>
              Close
            </button>
          </Ending>
        </>
      );
    case "dropped":
      return (
        <Ending
          tone="warn"
          text="It didn't go through. Nothing changed. You can try again."
        >
          <button type="button" className="btn btn-primary" onClick={retry}>
            Try again
          </button>
        </Ending>
      );
    case "done":
      return <Done t={t} summary={summary} action={action} close={close} />;
  }
}

function Done({
  t,
  summary,
  action,
  close,
}: {
  t: Tracked;
  summary: TxSummary;
  action: TxAction;
  close: () => void;
}) {
  const { now } = useDeps();
  const w = summary.repayWindow;
  return (
    <div className="done" role="status">
      <div className="done-check ring" aria-hidden="true">
        ✓
      </div>
      <h3 className="display">{t.doneText}</h3>
      {summary.doneSub && <p className="muted">{summary.doneSub}</p>}
      <TxHashLine txHash={t.txHash} />
      <div className="row-actions">
        {(action.kind === "take" || action.kind === "create") && t.name ? (
          <Link
            className="btn btn-primary"
            to={`/positions/${t.name}`}
            onClick={close}
          >
            {action.kind === "take" ? "See loan" : "See offer"}
          </Link>
        ) : (
          <button type="button" className="btn btn-primary" onClick={close}>
            Close
          </button>
        )}
        {w && (
          <CalendarButton
            uid={t.txHash}
            from={w.from}
            to={w.to}
            title={summary.title.replace("Borrow", "Repay")}
            now={now()}
          />
        )}
      </div>
    </div>
  );
}

export function CalendarButton(props: {
  uid: string;
  from: number;
  to: number;
  title: string;
  now: number;
}) {
  return (
    <button
      type="button"
      className="btn btn-secondary"
      onClick={() => {
        const ics = repayIcs({
          ...props,
          description: `YieldLoan repay window: ${formatDate(props.from)} to ${formatDate(props.to)}.`,
        });
        const url = URL.createObjectURL(
          new Blob([ics], { type: "text/calendar" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = "yieldloan-repay.ics";
        a.click();
        URL.revokeObjectURL(url);
      }}
    >
      Add to calendar
    </button>
  );
}

function Review({
  action,
  summary,
  config,
  close,
}: {
  action: TxAction;
  summary: TxSummary;
  config: AppConfig;
  close: () => void;
}) {
  const { wallet, funds, machine, open } = useWallet();
  const { sign, pending, update } = useTx();
  // The DRep picker answers null while its typed id is not valid: block signing.
  const [badDrep, setBadDrep] = useState(false);
  const offerId = action.kind === "take" ? action.offer.id : null;
  // Liveness: an offer that left the book while the sheet is open.
  const book = useApi((a) => a.offers(), offerId ? "offers" : null, {
    pollMs: 20_000,
  });
  const gone =
    offerId !== null &&
    book.state === "ready" &&
    !book.data.offers.some((o) => o.id === offerId);
  if (gone) {
    return (
      <Ending tone="warn" text="This offer was taken by someone else. Refresh.">
        <button type="button" className="btn btn-primary" onClick={close}>
          Back to offers
        </button>
      </Ending>
    );
  }
  // The latest quote: the book re-reads the price, so what is signed matches what is shown.
  const fresh =
    action.kind === "take" && book.state === "ready"
      ? (book.data.offers.find((o) => o.id === offerId) ?? null)
      : null;
  const stale =
    action.kind === "take" &&
    book.state === "ready" &&
    (book.data.price?.fresh !== true || (fresh?.quote ?? null) === null);
  const issue = machine.kind === "connected" ? machine.issue : null;
  const name = positionNameOf(action);
  const busy = name !== null && pending.has(name);
  const blocked = !wallet
    ? null
    : issue === "wrong-network"
      ? "Your wallet is on another network. Switch it, then try again."
      : issue === "locked"
        ? "Unlock your wallet to continue."
        : issue === "account-changed"
          ? "Your wallet switched account. Reconnect to use it."
          : busy
            ? "A transaction for this is still confirming."
            : stale
              ? "The price is being updated. Try again in a minute."
              : badDrep
                ? "Enter a DRep id (drep1…), or pick Abstain."
                : null;
  return (
    <div className="review">
      {action.kind === "take" && (
        <BeforeAfter
          offer={fresh ?? action.offer}
          config={config}
          funds={funds}
        />
      )}
      <ul className="sentences">
        {summary.sentences.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      {action.kind === "take" && (
        <details className="details" open={action.drep !== null}>
          <summary>Your vote (optional)</summary>
          <DRepPicker
            value={action.drep ?? { kind: "abstain" }}
            onChange={(drep) => {
              setBadDrep(drep === null);
              if (drep) update({ ...action, drep });
            }}
          />
        </details>
      )}
      <details className="details">
        <summary>Details</summary>
        <dl className="rows">
          {summary.lines.map((l) => (
            <div key={l.label}>
              <dt>{l.label}</dt>
              <dd>{l.value}</dd>
            </div>
          ))}
        </dl>
      </details>
      {summary.warning && <p className="well well--warn">{summary.warning}</p>}
      {blocked && <p className="well well--warn">{blocked}</p>}
      {wallet ? (
        <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={blocked !== null}
          onClick={sign}
        >
          {summary.title}
        </button>
      ) : (
        <>
          <p className="muted">
            Connect a wallet to continue. Nothing is signed until you confirm.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={open}
          >
            Connect wallet
          </button>
        </>
      )}
    </div>
  );
}

function BeforeAfter({
  offer,
  config,
  funds,
}: {
  offer: OfferRow;
  config: AppConfig;
  funds: ReturnType<typeof useWallet>["funds"];
}) {
  if (funds?.state !== "ready" || offer.quote === null) return null;
  const d = config.principal.decimals;
  const ada = funds.data.spendableLovelace;
  const after = ada - offer.quote.collateralLovelace;
  return (
    <div className="before-after">
      <div className="well">
        <div className="muted small">ADA in wallet</div>
        <div className="display num">
          {formatWhole(ada, 6)} <span className="muted">→</span>{" "}
          {formatWhole(after < 0n ? 0n : after, 6)}
        </div>
      </div>
      <div className="well">
        <div className="muted small">{config.principal.ticker} in wallet</div>
        <div className="display num">
          {formatWhole(funds.data.principal, d)}{" "}
          <span className="muted">→</span>{" "}
          {formatWhole(funds.data.principal + offer.terms.principalAmount, d)}
        </div>
      </div>
    </div>
  );
}
