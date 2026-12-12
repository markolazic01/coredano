import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, usePools, usePrice } from "../app/useMarket";
import { useNow } from "../app/useNow";
import { useWallet } from "../app/wallet";
import { DRepPicker } from "../components/DRepPicker";
import { ErrorMessage } from "../components/ErrorMessage";
import { CalendarButton } from "../components/TxSheet";
import {
  Countdown,
  Load,
  Notices,
  Pill,
  RiskBadge,
  Skeleton,
  pillTone,
} from "../components/ui";
import { ApiError } from "../lib/api/client";
import type {
  ActionId,
  AppConfig,
  EventView,
  PortfolioItem,
  PositionDetail,
  PriceView,
} from "../lib/api/schemas";
import {
  drepLabel,
  formatAda,
  formatToken,
  formatWhen,
  formatWhole,
  poolLabel,
  shortAddress,
} from "../lib/format";
import { addressProblem } from "../lib/lendForm";
import {
  collateralFor,
  coverage,
  formatPct,
  ratioText,
  riskLine,
} from "../lib/loan";
import {
  ACTION_LABEL,
  actionsFor,
  NEEDS_FORM,
  noticesOf,
  phaseAt,
  statusOf,
  timelineOf,
  viewerOf,
  type ActionState,
  type Side,
  type Viewer,
} from "../lib/position";
import type { DRepChoice } from "../lib/tx/builders";
import { END_TEXT, termWords } from "../lib/terms";

/** ROUTE-2: a shareable position page; every state of spec 4.1 renders, a 404 says so plainly. */
export default function Position() {
  const { name = "" } = useParams();
  const config = useConfig();
  const pos = useApi((a) => a.position(name), `position:${name}`, {
    pollMs: 10_000,
  });
  if (
    pos.state === "error" &&
    pos.error instanceof ApiError &&
    pos.error.status === 404
  ) {
    return (
      <section className="card empty">
        <h1 className="display">No such position yet.</h1>
        <p className="muted">
          If it was just created, it shows up here within a minute. Otherwise
          check the link.
        </p>
        <Link className="btn btn-secondary" to="/portfolio">
          Back to portfolio
        </Link>
      </section>
    );
  }
  if (config.state === "error")
    return <ErrorMessage error={config.error} retry={config.retry} />;
  return (
    <Load
      value={pos}
      skeleton={<Skeleton lines={8} height={28} label="Loading the position" />}
    >
      {(p) =>
        config.state === "ready" ? (
          <PositionBody p={p} config={config.data} />
        ) : (
          <Skeleton lines={8} height={28} />
        )
      }
    </Load>
  );
}

function useViewer(id: string): { viewer: Viewer; items: PortfolioItem[] } {
  const { wallet } = useWallet();
  const address = wallet?.address ?? null;
  const portfolio = useApi(
    (a) => a.portfolio(address === null ? [] : [address]),
    address === null ? null : `portfolio:${address}`,
    { pollMs: 20_000 },
  );
  const items =
    portfolio.state === "ready"
      ? portfolio.data.items.filter((i) => i.positionId === id)
      : [];
  return { viewer: viewerOf(items), items };
}

function PositionBody({ p, config }: { p: PositionDetail; config: AppConfig }) {
  const now = useNow();
  const { wallet } = useWallet();
  const { viewer, items } = useViewer(p.id);
  const price = usePrice();
  const pools = usePools();
  const poolList = pools.state === "ready" ? pools.data.pools : [];
  const quotePrice =
    price.state === "ready" && price.data.fresh ? price.data : null;
  const { decimals, ticker } = config.principal;
  const dayMs = config.dayMs;
  const side: Side | null = viewer.lender
    ? "lender"
    : viewer.borrower || viewer.oldBorrower
      ? "borrower"
      : null;
  const sctx = {
    now,
    dayMs,
    ticker,
    decimals,
    tok: (n: bigint) => formatToken(n, decimals, ticker),
    ada: (n: bigint) => `${formatWhole(n, 6)} ADA`,
  };
  const status = statusOf(
    p,
    side,
    !viewer.oldBorrower || viewer.borrower,
    sctx,
  );
  const phase = phaseAt(p, now);
  const acts = actionsFor(p, viewer, {
    now,
    dayMs,
    address: wallet?.address ?? null,
  });
  const unitOf = (s: Side) =>
    items.find((i) => i.side === s && (s === "lender" || i.current))?.unit ??
    null;
  const title =
    p.state === "offer"
      ? `Offer · ${formatWhole(p.terms.principalAmount, decimals)} ${ticker}`
      : `Loan · ${formatWhole(p.terms.principalAmount, decimals)} ${ticker}`;

  return (
    <>
      <Link to="/portfolio" className="btn-link back-link">
        ← Portfolio
      </Link>
      <section className="card stack position-head" aria-label="Position">
        <div className="card-top">
          <h1 className="display">{title}</h1>
          <Pill tone={pillTone(status.tone)}>{status.pill}</Pill>
        </div>
        <div className="badges">
          <span className="badge">{termWords(p.terms.termMs, dayMs)}</span>
          <span className="badge">
            {ratioText(p.terms.ratioBps)} collateral
          </span>
          <span className="badge">
            {p.terms.end.kind === "keepLending"
              ? `Keep lending until ${formatWhen(p.terms.end.until, dayMs)}`
              : END_TEXT[p.terms.end.kind]}
          </span>
          <RiskBadge risk={p.risk} />
          {viewer.lender && (
            <span className="tag-caps">You hold the lender token</span>
          )}
          {viewer.borrower && (
            <span className="tag-caps">You hold the borrower token</span>
          )}
        </div>
        <p className="lede position-headline" role="status">
          {status.headline}
        </p>
        <p className="muted">{status.detail}</p>
        {status.next && (
          <Countdown at={status.next.at} now={now} label={status.next.label} />
        )}
        <Notices
          list={noticesOf(p, now, dayMs, p.events).filter(
            (n) => n.text !== status.pill,
          )}
        />
      </section>

      {phase !== "ended" && phase !== "closed" && p.state === "active" && (
        <LoanClock p={p} now={now} config={config} />
      )}
      {p.state === "active" && p.collateralLovelace !== null && (
        <Gauge
          p={p}
          price={price.state === "ready" ? price.data : null}
          config={config}
        />
      )}

      {viewer.lender && (
        <SidePanel
          title="Your lender side"
          side="lender"
          acts={acts.lender}
          p={p}
          config={config}
          unit={unitOf("lender")}
        >
          <dl className="rows">
            <Row
              label="Rewards so far"
              value={formatAda(p.stake.earnedLovelace)}
            />
            <Row
              label="Ready to withdraw"
              value={formatAda(p.stake.withdrawableLovelace)}
            />
            <Row
              label="Withdrawn"
              value={formatAda(p.stake.withdrawnLovelace)}
            />
            <Row label="Stake pool" value={poolLabel(poolList, p.stake.pool)} />
            {p.estYieldPct !== null && (
              <Row
                label="Estimated yield"
                value={`about ${formatPct(p.estYieldPct)} a year in ADA while lent`}
              />
            )}
          </dl>
        </SidePanel>
      )}
      {viewer.borrower && (
        <SidePanel
          title="Your borrower side"
          side="borrower"
          acts={acts.borrower}
          p={p}
          config={config}
          unit={unitOf("borrower")}
        >
          <dl className="rows">
            <Row
              label="You repay"
              value={formatToken(p.terms.principalAmount, decimals, ticker)}
            />
            <Row
              label="You get back"
              value={
                p.collateralLovelace === null
                  ? "—"
                  : formatAda(p.collateralLovelace)
              }
            />
            <Row label="Your vote" value={drepLabel(p.stake.drep)} />
            <Row
              label="Interest"
              value="none; the staking rewards go to the lender"
            />
          </dl>
        </SidePanel>
      )}
      {viewer.oldBorrower && !viewer.borrower && (
        <section className="card notice" aria-label="Your old borrower token">
          <p>
            You hold a borrower token of an earlier loan from this position.
            That loan defaulted; the token no longer does anything.
          </p>
        </section>
      )}
      {acts.anyone.length > 0 && (
        <SidePanel
          title={side === null ? "What you can do" : "Anyone can"}
          side={null}
          acts={acts.anyone}
          p={p}
          config={config}
          unit={null}
          price={quotePrice}
        >
          {acts.anyone.some((a) => a.id === "take") && (
            <p className="muted">
              Borrow from this offer on the Borrow page, or here: you'll see
              exactly what you lock and repay before signing.
            </p>
          )}
        </SidePanel>
      )}

      <details className="card details" open={side === null}>
        <summary className="strong">Terms and history</summary>
        <dl className="rows">
          <Row
            label="Amount"
            value={formatToken(p.terms.principalAmount, decimals, ticker)}
          />
          <Row label="Collateral" value={ratioText(p.terms.ratioBps)} />
          <Row
            label="Least ADA locked"
            value={formatAda(p.terms.minCollateralLovelace)}
          />
          <Row label="Term" value={termWords(p.terms.termMs, dayMs)} />
          <Row
            label="Rewards go to"
            value={
              p.terms.rewardsTo === null
                ? "the lender token holder"
                : shortAddress(p.terms.rewardsTo)
            }
          />
          <Row
            label="Repayments go to"
            value={
              p.terms.proceedsTo === null
                ? "the lender token holder"
                : shortAddress(p.terms.proceedsTo)
            }
          />
          <Row label="Loan number" value={String(p.cycle + 1)} />
          <Row label="Reserve" value={formatAda(p.reserveLovelace)} />
          {p.risk && (
            <Row
              label="Back-test"
              value={`${riskLine(p.risk)}; ${formatPct(p.risk.defaultPct)} defaulted`}
            />
          )}
          <Row
            label="Stake account"
            value={shortAddress(p.stake.rewardAddress)}
          />
        </dl>
        <h2 className="display small-head">History</h2>
        <ol className="events">
          {p.events.map((e) => (
            <li key={e.txHash + e.type} className="num">
              <span>{eventText(e)}</span>{" "}
              <span className="muted small">
                {formatWhen(e.time, dayMs)} ·{" "}
                <span className="mono">{e.txHash.slice(0, 8)}…</span>
              </span>
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}

const EVENT_TEXT: Record<EventView["type"], string> = {
  created: "Offer posted",
  taken: "Borrowed",
  repaid: "Repaid",
  reposted: "Repaid and reposted",
  claimed: "Claimed after a default",
  notice: "Notice given",
  payouts: "Payouts changed",
  closed: "Closed",
  withdrawn: "Rewards withdrawn",
  pool: "Stake pool changed",
  vote: "Vote changed",
  transferred: "Token transferred",
};

export function eventText(e: EventView): string {
  return `${EVENT_TEXT[e.type]}${e.cycle > 0 ? ` (loan ${String(e.cycle + 1)})` : ""}`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Opened → repay window → due → grace → claimable (spec 4.1); renewable: the period and the notice. */
function LoanClock({
  p,
  now,
  config,
}: {
  p: PositionDetail;
  now: number;
  config: AppConfig;
}) {
  const t = timelineOf(p, now);
  const dayMs = config.dayMs;
  if (t === null) {
    const r = p.renewal;
    return (
      <section className="card stack" aria-label="Renewal">
        <h2 className="display">
          Renews every {termWords(p.terms.termMs, dayMs)}
        </h2>
        <p>
          {r
            ? `Next renewal ${formatWhen(r.nextPeriodEnd, dayMs)}. Give notice by ${formatWhen(r.noticeBy, dayMs)} to end it then.`
            : "No transaction is needed to renew."}{" "}
          Without notice there is no due date and no repayment.
        </p>
      </section>
    );
  }
  const repayFrom = p.repayFrom ?? 0;
  const claimFrom = p.claimFrom ?? 0;
  const pct = (x: number) => `${String(x * 100)}%`;
  return (
    <section className="card stack" aria-label="Loan timeline">
      <div
        className="timeline"
        role="img"
        aria-label={`Opened ${formatWhen(t.start, dayMs)}; repay from ${formatWhen(repayFrom, dayMs)}; due ${formatWhen(p.due ?? 0, dayMs)}; the lender may claim from ${formatWhen(claimFrom, dayMs)}`}
      >
        <div className="timeline-bar">
          <div className="timeline-done" style={{ width: pct(t.today) }} />
          <div
            className="timeline-window"
            style={{ left: pct(t.window), width: pct(t.due - t.window) }}
          />
          <div className="timeline-grace" style={{ left: pct(t.due) }} />
          <div className="timeline-today" style={{ left: pct(t.today) }} />
        </div>
        <div className="timeline-labels small muted num">
          <span>Opened {formatWhen(t.start, dayMs)}</span>
          <span>Due {formatWhen(p.due ?? 0, dayMs)}</span>
          <span>Claimable {formatWhen(claimFrom, dayMs)}</span>
        </div>
      </div>
      <div className="row-actions">
        <CalendarButton
          uid={p.id}
          from={repayFrom}
          to={claimFrom}
          title={`Repay ${formatToken(p.terms.principalAmount, config.principal.decimals, config.principal.ticker)}`}
          now={now}
        />
        <span className="muted small">
          Repay window {formatWhen(repayFrom, dayMs)} –{" "}
          {formatWhen(claimFrom, dayMs)} (grace included)
        </span>
      </div>
    </section>
  );
}

/** The locked ADA against the loan at the published price; informational, nothing is ever sold. */
function Gauge({
  p,
  price,
  config,
}: {
  p: PositionDetail;
  price: PriceView | null;
  config: AppConfig;
}) {
  if (price === null || p.collateralLovelace === null) return null;
  const { decimals, ticker } = config.principal;
  const cover = coverage(
    p.collateralLovelace,
    p.terms.principalAmount,
    price.adaPrice,
    decimals,
  );
  const max = Math.max(p.terms.ratioBps / 10_000, cover, 1) * 1.1;
  const at = Math.min(1, cover / max);
  const tone =
    cover >= 1.5 ? "comfortable" : cover >= 1 ? "tight" : "under-water";
  return (
    <section className="card stack" aria-label="Collateral">
      <div className="card-top">
        <h2 className="display">Collateral</h2>
        <span className={`strong health health--${tone}`}>
          ADA worth {cover.toFixed(1)}× the loan
        </span>
      </div>
      <div
        className="gauge"
        role="meter"
        aria-label="Locked ADA value as a multiple of the loan"
        aria-valuemin={0}
        aria-valuemax={Number(max.toFixed(2))}
        aria-valuenow={Number(cover.toFixed(2))}
        aria-valuetext={`${cover.toFixed(1)} times the loan`}
      >
        <div
          className={`gauge-fill gauge-fill--${tone}`}
          style={{ width: `${String(at * 100)}%` }}
        />
        <div
          className="gauge-mark"
          style={{ left: `${String((1 / max) * 100)}%` }}
          aria-hidden="true"
        />
      </div>
      <p className="small muted">
        {formatAda(p.collateralLovelace, 0)} at 1 ADA ={" "}
        {price.adaPrice.toFixed(2)} {ticker} (the protocol's published price,
        for information only). The mark is 1×: below it the ADA is worth less
        than the repayment. Nothing is ever sold; there is no liquidation.
      </p>
    </section>
  );
}

type FormId = "setPayouts" | "changePool" | "changeVote" | "transfer";

/** One side's buttons; disabled ones say why (INTERFACES.md 5). */
function SidePanel({
  title,
  side,
  acts,
  p,
  config,
  unit,
  price = null,
  children,
}: {
  title: string;
  side: Side | null;
  acts: ActionState[];
  p: PositionDetail;
  config: AppConfig;
  unit: string | null;
  /** a fresh published price, to quote a Take from this page */
  price?: PriceView | null;
  children?: ReactNode;
}) {
  const { start, pending } = useTx();
  const [form, setForm] = useState<FormId | null>(null);
  const busy = pending.has(p.id);
  const run = (id: ActionId) => {
    switch (id) {
      case "take":
        start({
          kind: "take",
          offer: {
            ...p,
            quote:
              price === null
                ? null
                : {
                    collateralLovelace: collateralFor(
                      p.terms.principalAmount,
                      p.terms.ratioBps,
                      p.terms.minCollateralLovelace,
                      price,
                    ),
                    priceAsOf: price.asOf,
                  },
          },
          drep: null,
        });
        return;
      case "repay":
      case "claim":
      case "close":
      case "withdraw":
        start({ kind: id, position: p });
        return;
      case "giveNotice":
        start({ kind: "giveNotice", position: p, as: side ?? "lender" });
        return;
      case "setPayouts":
      case "changePool":
      case "changeVote":
      case "transfer":
        setForm((f) => (f === id ? null : id));
        return;
    }
  };
  const danger = (id: ActionId) => id === "claim";
  return (
    <section className="card stack side-panel" aria-label={title}>
      <h2 className="display">{title}</h2>
      {children}
      {busy && (
        <p className="pill pill--neutral shimmer" role="status">
          A transaction for this position is confirming.
        </p>
      )}
      <div className="action-grid">
        {acts.map((a) => {
          const reasonId = `${p.id}-${side ?? "any"}-${a.id}-why`;
          const primary =
            a.enabled && !NEEDS_FORM.has(a.id) && a.id !== "withdraw";
          return (
            <div key={a.id} className="action">
              <button
                type="button"
                className={`btn ${primary ? (danger(a.id) ? "btn-danger" : "btn-primary") : "btn-secondary"}`}
                disabled={!a.enabled || busy}
                aria-describedby={a.reason ? reasonId : undefined}
                aria-expanded={NEEDS_FORM.has(a.id) ? form === a.id : undefined}
                onClick={() => {
                  run(a.id);
                }}
              >
                {a.id === "close" && p.state === "offer"
                  ? "Close offer"
                  : ACTION_LABEL[a.id]}
                {a.id === "repay" &&
                  ` ${formatToken(p.terms.principalAmount, config.principal.decimals, config.principal.ticker)}`}
              </button>
              {a.reason && (
                <span id={reasonId} className="small muted">
                  {a.reason}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {form === "changePool" && (
        <PoolForm
          current={p.stake.pool}
          onReview={(pool, label) => {
            start({ kind: "changePool", position: p, pool, poolLabel: label });
          }}
        />
      )}
      {form === "setPayouts" && (
        <PayoutsForm
          p={p}
          loanAddress={config.deployment.loan.address}
          onReview={(rewardsTo, proceedsTo) => {
            start({ kind: "setPayouts", position: p, rewardsTo, proceedsTo });
          }}
        />
      )}
      {form === "changeVote" && (
        <VoteForm
          onReview={(drep) => {
            start({ kind: "changeVote", position: p, drep });
          }}
        />
      )}
      {form === "transfer" && side !== null && unit !== null && (
        <TransferForm
          p={p}
          side={side}
          loanAddress={config.deployment.loan.address}
          onReview={(to) => {
            start({ kind: "transfer", position: p, side, unit, to });
          }}
        />
      )}
    </section>
  );
}

function PoolForm({
  current,
  onReview,
}: {
  current: string | null;
  onReview: (pool: string, label: string) => void;
}) {
  const pools = usePools();
  const list = pools.state === "ready" ? pools.data.pools : [];
  const [pick, setPick] = useState<string | null>(null);
  const pool = pick ?? list.find((x) => x.id !== current)?.id ?? null;
  return (
    <form
      className="inline-form"
      aria-label="Change pool"
      onSubmit={(e) => {
        e.preventDefault();
        if (pool !== null) onReview(pool, poolLabel(list, pool));
      }}
    >
      <label className="stack-tight">
        <span className="strong small">Stake pool</span>
        <select
          value={pool ?? ""}
          onChange={(e) => {
            setPick(e.target.value);
          }}
        >
          {list.map((x) => (
            <option key={x.id} value={x.id}>
              {poolLabel(list, x.id)}
              {x.id === current ? " (current)" : ""}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        className="btn btn-primary"
        disabled={pool === null || pool === current}
      >
        Review
      </button>
    </form>
  );
}

function PayoutsForm({
  p,
  loanAddress,
  onReview,
}: {
  p: PositionDetail;
  loanAddress: string;
  onReview: (rewardsTo: string | null, proceedsTo: string | null) => void;
}) {
  const [rewards, setRewards] = useState(p.terms.rewardsTo ?? "");
  const [proceeds, setProceeds] = useState(p.terms.proceedsTo ?? "");
  const problem = (t: string) =>
    t.trim() === "" ? null : addressProblem(t, loanAddress);
  const rp = problem(rewards);
  const pp = problem(proceeds);
  const same =
    (rewards.trim() || null) === p.terms.rewardsTo &&
    (proceeds.trim() || null) === p.terms.proceedsTo;
  return (
    <form
      className="inline-form"
      aria-label="Change payouts"
      onSubmit={(e) => {
        e.preventDefault();
        if (rp === null && pp === null && !same)
          onReview(rewards.trim() || null, proceeds.trim() || null);
      }}
    >
      <label className="stack-tight">
        <span className="strong small">Send rewards to</span>
        <input
          className="text-input mono"
          placeholder="Whoever holds the lender token"
          value={rewards}
          aria-invalid={rp !== null}
          spellCheck={false}
          onChange={(e) => {
            setRewards(e.target.value);
          }}
        />
        {rp && <span className="field-error">{rp}</span>}
      </label>
      <label className="stack-tight">
        <span className="strong small">Send repayments to</span>
        <input
          className="text-input mono"
          placeholder="Whoever holds the lender token"
          value={proceeds}
          aria-invalid={pp !== null}
          spellCheck={false}
          onChange={(e) => {
            setProceeds(e.target.value);
          }}
        />
        {pp && <span className="field-error">{pp}</span>}
      </label>
      <p className="small muted">
        Empty means: whoever holds the lender token.
      </p>
      <button
        type="submit"
        className="btn btn-primary"
        disabled={rp !== null || pp !== null || same}
      >
        Review
      </button>
    </form>
  );
}

function VoteForm({ onReview }: { onReview: (d: DRepChoice) => void }) {
  const [drep, setDrep] = useState<DRepChoice | null>({ kind: "abstain" });
  return (
    <form
      className="inline-form"
      aria-label="Change vote"
      onSubmit={(e) => {
        e.preventDefault();
        if (drep) onReview(drep);
      }}
    >
      <DRepPicker value={drep} onChange={setDrep} />
      <button
        type="submit"
        className="btn btn-primary"
        disabled={drep === null}
      >
        Review
      </button>
    </form>
  );
}

function TransferForm({
  p,
  side,
  loanAddress,
  onReview,
}: {
  p: PositionDetail;
  side: Side;
  loanAddress: string;
  onReview: (to: string) => void;
}) {
  const [to, setTo] = useState("");
  const problem = to.trim() === "" ? null : addressProblem(to, loanAddress);
  const custom =
    side === "lender" &&
    (p.terms.rewardsTo !== null || p.terms.proceedsTo !== null);
  return (
    <form
      className="inline-form"
      aria-label="Transfer"
      onSubmit={(e) => {
        e.preventDefault();
        if (to.trim() !== "" && problem === null) onReview(to.trim());
      }}
    >
      <p>
        Send your {side} token to another address: whoever holds it holds the{" "}
        {side} side, at once.
      </p>
      <label className="stack-tight">
        <span className="strong small">To address</span>
        <input
          className="text-input mono"
          placeholder="addr_test1…"
          value={to}
          aria-invalid={problem !== null}
          spellCheck={false}
          onChange={(e) => {
            setTo(e.target.value);
          }}
        />
        {problem && <span className="field-error">{problem}</span>}
      </label>
      <p className="well well--warn small">
        Sending to a wrong address is permanent.
        {custom &&
          " This position has a custom payout address: it keeps paying the old address until the new holder changes it."}
      </p>
      <p className="small muted">
        Selling on a marketplace is on the roadmap. For now, send the token to
        the buyer, or list it on any Cardano marketplace yourself.
      </p>
      <button
        type="submit"
        className="btn btn-primary"
        disabled={to.trim() === "" || problem !== null}
      >
        Review transfer
      </button>
    </form>
  );
}
