import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import type { AppConfig, OfferView } from "../lib/api/schemas";
import type { Network } from "../lib/env";
import { formatDate, formatWhole } from "../lib/format";
import { repayIcs } from "../lib/ics";
import { collateralUsd } from "../lib/loan";
import type { FlowStep, Sheet as SheetState, Tracked } from "../lib/tx/machine";
import {
  protocolFee,
  describeTx,
  type TxAction,
  type TxSummary,
} from "../lib/tx/summary";
import { ErrorMessage } from "./ErrorMessage";
import { Sheet } from "./Sheet";
import { Skeleton } from "./ui";

export function explorerUrl(network: Network, txHash: string): string | null {
  return network === "preprod"
    ? `https://preprod.cardanoscan.io/transaction/${txHash}`
    : null;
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
          walletStake: wallet?.stakeAddress,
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
            sheet.action.kind === "acceptOffer"
              ? "Someone filled this offer first. Pick another."
              : sheet.action.kind === "createOffer"
                ? "Your wallet's coins changed meanwhile. Try again."
                : "This was already closed in another tab or wallet."
          }
        >
          <button type="button" className="btn btn-primary" onClick={close}>
            {sheet.action.kind === "acceptOffer" ? "Back to offers" : "Close"}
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
    <ol className="stepper" role="status" aria-live="polite">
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
        {action.kind === "acceptOffer" || action.kind === "createOffer" ? (
          <Link className="btn btn-primary" to="/portfolio" onClick={close}>
            {action.kind === "acceptOffer" ? "See loan" : "See offer"}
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
  const { sign, pending } = useTx();
  const offerName = action.kind === "acceptOffer" ? action.offer.name : null;
  // Liveness: an offer that left the book while the sheet is open (UX_SPEC.md section 5).
  const book = useApi((a) => a.offers(), offerName ? "offers" : null, {
    pollMs: 20_000,
  });
  const gone =
    offerName !== null &&
    book.state === "ready" &&
    !book.data.offers.some((o) => o.name === offerName);
  if (gone) {
    return (
      <Ending tone="warn" text="Taken a moment ago.">
        <button type="button" className="btn btn-primary" onClick={close}>
          Back to offers
        </button>
      </Ending>
    );
  }
  const issue = machine.kind === "connected" ? machine.issue : null;
  const name =
    action.kind === "createOffer"
      ? null
      : action.kind === "acceptOffer" || action.kind === "cancelOffer"
        ? action.offer.name
        : action.loan.name;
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
            : null;
  return (
    <div className="review">
      {action.kind === "acceptOffer" && (
        <BeforeAfter offer={action.offer} config={config} funds={funds} />
      )}
      <ul className="sentences">
        {summary.sentences.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      {action.kind === "acceptOffer" && config.adaUsd !== null && (
        <WhatIf offer={action.offer} config={config} adaUsd={config.adaUsd} />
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
  offer: OfferView;
  config: AppConfig;
  funds: ReturnType<typeof useWallet>["funds"];
}) {
  if (funds?.state !== "ready") return null;
  const fee = protocolFee(
    offer.principalAmount,
    offer.durationMs,
    config.params,
  );
  const d = config.principal.decimals;
  const ada = funds.data.spendableLovelace;
  const after = ada - offer.collateralLovelace;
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
          {formatWhole(funds.data.principal + offer.principalAmount - fee, d)}
        </div>
      </div>
    </div>
  );
}

function WhatIf({
  offer,
  config,
  adaUsd,
}: {
  offer: OfferView;
  config: AppConfig;
  adaUsd: number;
}) {
  const [price, setPrice] = useState(adaUsd);
  const worth = collateralUsd(offer.collateralLovelace, price);
  const debt = Number(offer.repayAmount) / 10 ** config.principal.decimals;
  const repayText = `${formatWhole(offer.repayAmount, config.principal.decimals)} ${config.principal.ticker}`;
  const usd = `$${Math.round(worth).toLocaleString("en-US")}`;
  return (
    <details className="whatif">
      <summary>What if ADA drops?</summary>
      <label className="whatif-row">
        <span>ADA price</span>
        <span className="num strong">${price.toFixed(2)}</span>
        <input
          type="range"
          min={Math.max(0.01, adaUsd * 0.1).toFixed(2)}
          max={(adaUsd * 2).toFixed(2)}
          step="0.01"
          value={price}
          aria-label="ADA price"
          onChange={(e) => {
            setPrice(Number(e.target.value));
          }}
        />
      </label>
      <p className={worth >= debt ? "" : "warn-text"} aria-live="polite">
        {worth >= debt
          ? `Repaying ${repayText} gets back ADA worth ${usd}.`
          : `Your ADA (${usd}) is worth less than the debt. You could keep the ${config.principal.ticker} and let the lender claim. Nothing is ever sold.`}
      </p>
    </details>
  );
}
