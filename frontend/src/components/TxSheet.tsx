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
import { termWords } from "../lib/terms";
import { Button } from "./Button";
import { ConfirmMoment } from "./ConfirmMoment";
import { ErrorMessage } from "./ErrorMessage";
import { InfoTooltip } from "./InfoTooltip";
import { LabelValues } from "./LabelValue";
import { RiskMeter } from "./RiskMeter";
import { Sheet } from "./Sheet";
import { Skeleton } from "./ui";
import "./TxSheet.css";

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
          <p className="muted small">
            Decline in your wallet and nothing is sent.
          </p>
          <Button onClick={close}>Stop waiting</Button>
        </>
      );
    case "declined":
      return (
        <Ending tone="neutral" text="Declined. Nothing was sent.">
          <Button importance="primary" wide onClick={sign}>
            Try again
          </Button>
        </Ending>
      );
    case "taken":
      return (
        <Ending
          tone="warn"
          text={
            sheet.action.kind === "take"
              ? "Someone else took this offer."
              : sheet.action.kind === "create"
                ? "Your wallet changed. Try again."
                : "This position changed. Refresh."
          }
        >
          <Button importance="primary" wide onClick={close}>
            {sheet.action.kind === "take" ? "Back to offers" : "Close"}
          </Button>
        </Ending>
      );
    case "error":
      return (
        <>
          <ErrorMessage error={sheet.error} />
          <Button importance="primary" wide onClick={sign}>
            Try again
          </Button>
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
        className={`txs-line${tone === "warn" ? " txs-line--warn" : ""}`}
        role="status"
      >
        {text}
      </p>
      <div className="txs-actions">{children}</div>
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
          <Ending tone="neutral" text="Slower than usual. Safe to close.">
            <Button wide onClick={close}>
              Close
            </Button>
          </Ending>
        </>
      );
    case "unknown":
      return (
        <>
          <Stepper step="confirming" summary={summary} txHash={t.txHash} />
          <Ending
            tone="warn"
            text="Not confirmed yet. Signing again is off until the chain answers."
          >
            <Button wide onClick={close}>
              Close
            </Button>
          </Ending>
        </>
      );
    case "dropped":
      return (
        <Ending tone="warn" text="Didn't go through. Nothing changed.">
          <Button importance="primary" wide onClick={retry}>
            Try again
          </Button>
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
    <ConfirmMoment
      title={t.doneText}
      detail={<TxHashLine txHash={t.txHash} />}
      testId="tx-done"
    >
      <LabelValues
        rows={t.doneRows ?? summary.doneRows}
        label="Result"
        closed
      />
      <div className="txs-actions">
        {(action.kind === "take" || action.kind === "create") && t.name ? (
          <Link
            className="yl-btn yl-btn--primary yl-btn--wide"
            to={`/positions/${t.name}`}
            onClick={close}
          >
            {action.kind === "take" ? "See loan" : "See offer"}
          </Link>
        ) : (
          // "Done", not "Close": a lender's next step is the Close action, and the two read alike.
          <Button importance="primary" wide onClick={close}>
            Done
          </Button>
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
    </ConfirmMoment>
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
    <Button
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
    </Button>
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
  const { sign, pending } = useTx();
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
      <Ending tone="warn" text="Someone else took this offer.">
        <Button importance="primary" wide onClick={close}>
          Back to offers
        </Button>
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
      ? "Wallet on another network. Switch it."
      : issue === "locked"
        ? "Unlock your wallet to continue."
        : issue === "account-changed"
          ? "Wallet switched account. Reconnect."
          : busy
            ? "Still confirming a transaction."
            : stale
              ? "Price updating. Try again in a minute."
              : null;
  return (
    <div className="review">
      {action.kind === "take" && (
        <>
          <TakeHero offer={fresh ?? action.offer} config={config} />
          <BeforeAfter
            offer={fresh ?? action.offer}
            config={config}
            funds={funds}
          />
        </>
      )}
      <LabelValues rows={summary.rows} label="Summary" closed />
      {summary.lines.length > 0 && (
        <details className="details">
          <summary>Details</summary>
          <LabelValues rows={summary.lines} />
        </details>
      )}
      {summary.warning && (
        <p className="txs-line txs-line--warn">
          <WarnIcon />
          <span>{summary.warning}</span>
          {summary.warningTip && (
            <InfoTooltip label="this warning" align="end">
              {summary.warningTip}
            </InfoTooltip>
          )}
        </p>
      )}
      {blocked && <p className="txs-line txs-line--warn">{blocked}</p>}
      <div className="txs-foot">
        {wallet ? (
          <Button
            importance="primary"
            wide
            disabled={blocked !== null}
            onClick={sign}
          >
            {summary.title}
          </Button>
        ) : (
          <Button importance="primary" wide onClick={open}>
            Connect wallet
          </Button>
        )}
        <p className="muted small txs-hint">You sign in your wallet.</p>
      </div>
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
    <div className="txs-tiles">
      <div className="txs-tile">
        <span className="txs-tile-label">ADA in wallet</span>
        <span className="num txs-tile-value">
          {formatWhole(ada, 6)} <span className="txs-arrow">→</span>{" "}
          {formatWhole(after < 0n ? 0n : after, 6)}
        </span>
      </div>
      <div className="txs-tile">
        <span className="txs-tile-label">
          {config.principal.ticker} in wallet
        </span>
        <span className="num txs-tile-value">
          {formatWhole(funds.data.principal, d)}{" "}
          <span className="txs-arrow">→</span>{" "}
          {formatWhole(funds.data.principal + offer.terms.principalAmount, d)}
        </span>
      </div>
    </div>
  );
}

/** The take review's headline: what you get, for how long, and the risk (design "Review loan"). */
function TakeHero({ offer, config }: { offer: OfferRow; config: AppConfig }) {
  return (
    <div className="txs-hero">
      <p className="txs-hero-label">You get</p>
      <p className="txs-hero-amount">
        <span className="yl-fig">
          {formatWhole(offer.terms.principalAmount, config.principal.decimals)}
        </span>{" "}
        <span className="yl-unit">{config.principal.ticker}</span>
      </p>
      <p className="txs-hero-meta">
        <span className="muted">
          for {termWords(offer.terms.termMs, config.dayMs)}
        </span>
        <RiskMeter risk={offer.risk} />
      </p>
    </div>
  );
}

function WarnIcon() {
  return (
    <svg
      className="txs-warn-icon"
      width="18"
      height="18"
      viewBox="0 0 18 18"
      aria-hidden="true"
    >
      <path
        d="M9 2.2L16.4 15H1.6L9 2.2z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M9 7.2v3.6M9 12.9v.1"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
