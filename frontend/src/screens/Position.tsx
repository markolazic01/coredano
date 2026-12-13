import { usePortfolio } from "../app/usePortfolio";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { useTx } from "../app/txContext";
import { useApi } from "../app/useApi";
import { useConfig, usePrice } from "../app/useMarket";
import { useNow } from "../app/useNow";
import { useWallet } from "../app/wallet";
import { Button, type Importance } from "../components/Button";
import { Card } from "../components/Card";
import { Dot, StatusChip } from "../components/Chip";
import { CountUp } from "../components/CountUp";
import { ErrorMessage } from "../components/ErrorMessage";
import { InfoTooltip } from "../components/InfoTooltip";
import { LabelValues, type LabelValueRow } from "../components/LabelValue";
import { Ribbon } from "../components/Ribbon";
import { RiskMeter } from "../components/RiskMeter";
import { Sheet } from "../components/Sheet";
import { Load, Skeleton } from "../components/ui";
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
  formatAda,
  formatDate,
  formatIn,
  formatToken,
  formatWhen,
  formatWhole,
  shortAddress,
} from "../lib/format";
import { repayIcs } from "../lib/ics";
import { addressProblem } from "../lib/lendForm";
import {
  collateralFor,
  coverage,
  formatPct,
  ratioText,
  RISK_TEXT,
  riskLine,
} from "../lib/loan";
import {
  ACTION_LABEL,
  actionsFor,
  chipOf,
  NEEDS_FORM,
  NOTICE_MARGIN_MS,
  noticesOf,
  phaseAt,
  primaryAction,
  refOf,
  statusOf,
  stepsOf,
  viewerOf,
  type ActionState,
  type Notice,
  type Side,
  type Viewer,
} from "../lib/position";
import { END_TEXT, termWords } from "../lib/terms";
import type { TxAction } from "../lib/tx/summary";
import {
  checkFunds,
  fundsReason,
  type FundsState,
  type Units,
} from "../lib/wallet/needs";
import { RoleToken } from "./Portfolio";
import "./Position.css";

/** ROUTE-2: a shareable position page; every state of spec 4.1 renders, a 404 says so plainly. */
export default function Position() {
  const { name = "" } = useParams();
  const config = useConfig();
  const pos = useApi((a) => a.position(name), `position:${name}`, {
    pollMs: 10_000,
  });
  // A link that can't be a position id (28 bytes, hex): not found, never a raw API error.
  if (!/^[0-9a-f]{56}$/i.test(name)) {
    return (
      <Card className="ps-missing">
        <h1>No such position.</h1>
        <p className="ps-muted">
          Check the link: it isn't a YieldLoan loan or offer.
        </p>
        <Link className="yl-btn yl-btn--quiet" to="/portfolio">
          Back to portfolio
        </Link>
      </Card>
    );
  }
  if (
    pos.state === "error" &&
    pos.error instanceof ApiError &&
    pos.error.status === 404
  ) {
    return (
      <Card className="ps-missing">
        <h1>No such position yet.</h1>
        <p className="ps-muted">Just created? It shows up within a minute.</p>
        <Link className="yl-btn yl-btn--quiet" to="/portfolio">
          Back to portfolio
        </Link>
      </Card>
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
  const portfolio = usePortfolio(address);
  const items =
    portfolio.state === "ready"
      ? portfolio.data.items.filter((i) => i.positionId === id)
      : [];
  return { viewer: viewerOf(items), items };
}

const ACCRUING = new Set(["running", "before-window", "repay-window", "grace"]);

function PositionBody({ p, config }: { p: PositionDetail; config: AppConfig }) {
  const now = useNow();
  const { wallet, funds } = useWallet();
  const { viewer, items } = useViewer(p.id);
  const price = usePrice();
  const quotePrice =
    price.state === "ready" && price.data?.fresh === true ? price.data : null;
  const { decimals, ticker } = config.principal;
  const dayMs = config.dayMs;
  const side: Side | null = viewer.lender
    ? "lender"
    : viewer.borrower || viewer.oldBorrower
      ? "borrower"
      : null;
  const current = !viewer.oldBorrower || viewer.borrower;
  const tok = (n: bigint) => formatToken(n, decimals, ticker);
  const status = statusOf(p, side, current, {
    now,
    dayMs,
    ticker,
    decimals,
    tok,
    ada: (n: bigint) => `${formatWhole(n, 6)} ADA`,
  });
  const chip = chipOf(p, side, current, now, dayMs, p.events);
  const phase = phaseAt(p, now);
  const raw = actionsFor(p, viewer, {
    now,
    dayMs,
    address: wallet?.address ?? null,
    paused: config.settings.paused,
  });
  const gate =
    (s: Side | null) =>
    (list: ActionState[]): ActionState[] =>
      list.map((a) =>
        gateFunds(
          a,
          txActionOf(a.id, p, s, quotePrice),
          funds,
          config.principal,
        ),
      );
  const acts = {
    lender: gate("lender")(raw.lender),
    borrower: gate("borrower")(raw.borrower),
    anyone: gate(side)(raw.anyone),
  };
  const unitOf = (s: Side) =>
    items.find((i) => i.side === s && (s === "lender" || i.current))?.unit ??
    null;
  const amount = formatWhole(p.terms.principalAmount, decimals);
  const title =
    p.state === "offer"
      ? `${amount} ${ticker} offer`
      : side === "lender" && viewer.lender && !viewer.borrower
        ? `${amount} ${ticker} lent`
        : side === "borrower" && viewer.borrower && !viewer.lender
          ? `${amount} ${ticker} borrowed`
          : `${amount} ${ticker} loan`;
  const notices = noticesOf(p, now, dayMs, p.events).filter(
    (n) => n.text !== chip.word && CHIP_SAYS[n.kind] !== chip.word,
  );
  const ref = refOf(p);
  const both = viewer.lender && viewer.borrower;
  const mainSide: Side | null = both
    ? "lender"
    : viewer.lender
      ? "lender"
      : viewer.borrower
        ? "borrower"
        : null;

  const lenderHero = viewer.lender && (
    <LenderHero
      p={p}
      accruing={ACCRUING.has(phase)}
      withdraw={acts.lender.find((a) => a.id === "withdraw") ?? null}
    />
  );
  const borrowerHero = viewer.borrower && (
    <BorrowerHero
      p={p}
      tok={tok}
      repay={acts.borrower.find((a) => a.id === "repay") ?? null}
      phase={phase}
      extra={
        both ? (
          <ActionList
            side="borrower"
            acts={acts.borrower.filter((a) => a.id !== "repay")}
            p={p}
            config={config}
            unit={unitOf("borrower")}
          />
        ) : null
      }
    />
  );
  const anyoneCard = acts.anyone.length > 0 && (
    <ActionsCard
      title={side === null ? "What you can do" : "Anyone can"}
      region
      side={null}
      acts={acts.anyone}
      p={p}
      config={config}
      unit={null}
      price={quotePrice}
    />
  );

  const grid = (
    <div className="ps-grid">
      <div className="ps-main">
        {lenderHero}
        {both ? (
          <section aria-label="Your borrower side">{borrowerHero}</section>
        ) : (
          borrowerHero
        )}
        {viewer.oldBorrower && !viewer.borrower && (
          <Card className="ps-old" aria-label="Your old borrower token">
            <p>
              Old borrower token: no longer does anything.
              <InfoTooltip label="the old borrower token">
                It is from an earlier loan of this position, which defaulted.
              </InfoTooltip>
            </p>
          </Card>
        )}
        {phase !== "ended" && phase !== "closed" && p.state === "active" && (
          <LoanClock p={p} now={now} config={config} side={side} />
        )}
        {p.state === "active" && p.collateralLovelace !== null && (
          <Gauge
            p={p}
            price={price.state === "ready" ? price.data : null}
            config={config}
          />
        )}
        <History p={p} config={config} open={side === null} />
      </div>
      <aside className="ps-aside">
        <Details p={p} config={config} side={side} />
        {mainSide !== null && (
          <ActionsCard
            title={both ? "Lender actions" : "Actions"}
            side={mainSide}
            acts={(mainSide === "lender" ? acts.lender : acts.borrower).filter(
              (a) => !HERO.has(a.id),
            )}
            p={p}
            config={config}
            unit={unitOf(mainSide)}
          />
        )}
        {anyoneCard}
      </aside>
    </div>
  );

  return (
    <div className="ps">
      <nav aria-label="Breadcrumb" className="ps-crumbs">
        <Link to="/portfolio">Portfolio</Link> <span aria-hidden="true">/</span>{" "}
        <span>{ref}</span>
      </nav>
      <section className="ps-head" aria-label="Position">
        {side !== null && <RoleToken side={side} big />}
        <div className="ps-head-main">
          <p className="ps-role">
            <b>
              {side === "lender"
                ? "Lender side"
                : side === "borrower"
                  ? "Borrower side"
                  : ref}
            </b>
            <StatusChip tone={chip.tone}>{chip.word}</StatusChip>
          </p>
          <h1 className="num">{title}</h1>
          <p className="ps-headline" role="status">
            {status.headline}
            {status.tip && (
              <InfoTooltip label={status.headline}>{status.tip}</InfoTooltip>
            )}
          </p>
          <Notices list={notices} />
        </div>
        {status.next && (
          <div className="ps-next">
            <h2>{status.next.label}</h2>
            <p className="ps-next-date num">
              {formatWhen(status.next.at, dayMs)}
            </p>
            <p className="ps-next-rel num">
              {status.next.at <= now ? "now" : formatIn(status.next.at, now)}
            </p>
          </div>
        )}
      </section>
      {mainSide === null ? (
        grid
      ) : (
        <section
          className="ps-side"
          aria-label={
            mainSide === "lender" ? "Your lender side" : "Your borrower side"
          }
        >
          {grid}
        </section>
      )}
    </div>
  );
}

const HERO: ReadonlySet<ActionId> = new Set<ActionId>(["withdraw", "repay"]);

const CHIP_SAYS: Partial<Record<Notice["kind"], string>> = {
  reposted: "Repaid and reposted",
  "still-waiting": "Still waiting",
  "due-soon": "Due soon",
  "notice-given": "Notice given",
};

/** The notices of spec 7 that the chip does not already say; a live region. */
function Notices({ list }: { list: Notice[] }) {
  if (list.length === 0) return null;
  const loud = new Set<Notice["kind"]>([
    "window-open",
    "due-soon",
    "defaulted",
  ]);
  return (
    <ul className="ps-notices" aria-label="Notices" aria-live="polite">
      {list.map((n) => (
        <li key={n.kind}>
          {loud.has(n.kind) && <Dot />}
          {n.text}
        </li>
      ))}
    </ul>
  );
}

function LenderHero({
  p,
  accruing,
  withdraw,
}: {
  p: PositionDetail;
  accruing: boolean;
  withdraw: ActionState | null;
}) {
  const { start, pending } = useTx();
  const busy = pending.has(p.id);
  const ready = formatAda(p.stake.withdrawableLovelace);
  return (
    <Card raised flush className="ps-rewards" aria-labelledby={`${p.id}-rw`}>
      <div className="ps-rewards-top">
        <div>
          <h2 id={`${p.id}-rw`} className="ps-label">
            Rewards so far
            <InfoTooltip label="rewards">
              ADA staking rewards from the locked ADA, paid every epoch.
              Variable, not guaranteed. When withdrawn, 10% goes to the protocol
              and the rest is yours.
            </InfoTooltip>
          </h2>
          <p className="ps-fig">
            <CountUp
              className="yl-fig num yl-kv--accent"
              value={p.stake.earnedLovelace}
              from={0n}
              duration={1000}
              format={(n) => formatAda(n).replace(/ ADA$/, "")}
            />{" "}
            <span className="yl-unit">ADA</span>
          </p>
          <p className="ps-muted num">
            Ready to withdraw {ready}
            {p.estYieldPct !== null && accruing && (
              <> · ~{formatPct(p.estYieldPct)} /yr while lent</>
            )}
          </p>
        </div>
        {withdraw && (
          <ActionButton
            a={withdraw}
            p={p}
            sideKey="lender"
            importance="quiet"
            busy={busy}
            onRun={() => {
              start({ kind: "withdraw", position: p });
            }}
          />
        )}
      </div>
      <div className="ps-rewards-ribbon" aria-hidden="true">
        <Ribbon height={120} strokeWidth={1.6} flow={accruing} />
      </div>
    </Card>
  );
}

function BorrowerHero({
  p,
  tok,
  repay,
  phase,
  extra,
}: {
  p: PositionDetail;
  tok: (n: bigint) => string;
  repay: ActionState | null;
  phase: string;
  extra: ReactNode;
}) {
  const { start, pending } = useTx();
  const busy = pending.has(p.id);
  const [amount = "", unit = ""] = splitUnit(tok(p.terms.principalAmount));
  const live = phase === "repay-window" || phase === "grace";
  return (
    <Card raised className="ps-repay" aria-labelledby={`${p.id}-rp`}>
      <div className="ps-repay-figs">
        <div>
          <h2 id={`${p.id}-rp`} className="ps-label">
            You repay
          </h2>
          <p className="ps-fig">
            <span className="yl-fig num">{amount}</span>{" "}
            <span className="yl-unit">{unit}</span>
          </p>
        </div>
        <div className="ps-repay-back">
          <h3 className="ps-label">You get back</h3>
          <p>
            <span className="ps-fig-md num">
              {p.collateralLovelace === null
                ? "—"
                : formatWhole(p.collateralLovelace, 6)}
            </span>{" "}
            <span className="yl-unit">ADA</span>
          </p>
        </div>
      </div>
      {live && (
        <p className="ps-warn">
          <WarnIcon />
          Miss the window and the ADA goes to the lender.
        </p>
      )}
      {repay && (
        <ActionButton
          a={repay}
          p={p}
          sideKey="borrower"
          importance={repay.enabled ? "primary" : "quiet"}
          wide
          busy={busy}
          label={`Repay ${tok(p.terms.principalAmount)}`}
          onRun={() => {
            start({ kind: "repay", position: p });
          }}
        />
      )}
      {extra}
    </Card>
  );
}

const splitUnit = (s: string): string[] => {
  const i = s.lastIndexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
};

function WarnIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M9 2l7.5 13h-15z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M9 7v3.5M9 12.6v.1"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Details({
  p,
  config,
  side,
}: {
  p: PositionDetail;
  config: AppConfig;
  side: Side | null;
}) {
  const { decimals, ticker } = config.principal;
  const dayMs = config.dayMs;
  const locked =
    p.collateralLovelace === null
      ? null
      : `${formatWhole(p.collateralLovelace, 6)} ADA`;
  const collateral = `${ratioText(p.terms.ratioBps)}${p.risk ? ` · ${RISK_TEXT[p.risk.label]}` : ""}`;
  const end =
    p.terms.end.kind === "keepLending"
      ? `Keep lending to ${formatWhen(p.terms.end.until, dayMs)}`
      : END_TEXT[p.terms.end.kind];
  const term = termWords(p.terms.termMs, dayMs);
  const rows: LabelValueRow[] =
    side === "borrower"
      ? [
          ...(locked === null ? [] : [{ label: "ADA locked", value: locked }]),
          {
            label: "Borrowed",
            value: formatToken(p.terms.principalAmount, decimals, ticker),
          },
          {
            label: "Interest",
            value: "None",
            tip: "The staking rewards of the locked ADA go to the lender.",
          },
          {
            label: "Liquidation",
            value: "None",
            tip: "Nothing is ever sold, whatever the price of ADA does.",
          },
          { label: "Term", value: term },
        ]
      : side === "lender"
        ? [
            ...(locked === null
              ? []
              : [{ label: "Borrower locked", value: locked }]),
            { label: "Collateral", value: collateral },
            { label: "Term", value: term },
            { label: "At the end", value: end },
            {
              label: "Payouts go to",
              value:
                p.terms.rewardsTo === null && p.terms.proceedsTo === null
                  ? "Token holder"
                  : "Custom",
              tip:
                p.terms.rewardsTo === null && p.terms.proceedsTo === null
                  ? undefined
                  : payoutsTip(p.terms.rewardsTo, p.terms.proceedsTo),
            },
            {
              label: "Withdrawn",
              value: formatAda(p.stake.withdrawnLovelace),
            },
          ]
        : [
            {
              label: "Amount",
              value: formatToken(p.terms.principalAmount, decimals, ticker),
            },
            { label: "Collateral", value: ratioText(p.terms.ratioBps) },
            { label: "Term", value: term },
            { label: "At the end", value: end },
            ...(locked === null
              ? []
              : [{ label: "ADA locked", value: locked }]),
          ];
  return (
    <Card className="ps-details" aria-label="Details">
      {p.risk !== null && (
        <p className="ps-risk">
          <RiskMeter risk={p.risk} />
          <InfoTooltip label="the risk" align="end">
            {`Since Apr 2018: ${riskLine(p.risk)}.`}
          </InfoTooltip>
        </p>
      )}
      <LabelValues rows={rows} />
    </Card>
  );
}

const payoutsTip = (rewardsTo: string | null, proceedsTo: string | null) =>
  [
    `Rewards to ${rewardsTo === null ? "the lender token holder" : shortAddress(rewardsTo)}`,
    `repayments to ${proceedsTo === null ? "the lender token holder" : shortAddress(proceedsTo)}`,
  ].join("; ") + ".";

function History({
  p,
  config,
  open,
}: {
  p: PositionDetail;
  config: AppConfig;
  open: boolean;
}) {
  const { decimals, ticker } = config.principal;
  const dayMs = config.dayMs;
  return (
    <details className="yl-card ps-history" open={open}>
      <summary>Terms and history</summary>
      <LabelValues
        label="Terms"
        rows={[
          {
            label: "Amount",
            value: formatToken(p.terms.principalAmount, decimals, ticker),
          },
          { label: "Collateral", value: ratioText(p.terms.ratioBps) },
          {
            label: "Rewards to",
            value:
              p.terms.rewardsTo === null
                ? "Lender token holder"
                : shortAddress(p.terms.rewardsTo),
          },
          {
            label: "Repayments to",
            value:
              p.terms.proceedsTo === null
                ? "Lender token holder"
                : shortAddress(p.terms.proceedsTo),
          },
          { label: "Loan number", value: String(p.cycle + 1) },
          {
            label: "Reserve",
            value: formatAda(p.reserveLovelace),
            tip: "A little ADA kept at the position; it comes back on close.",
          },
          ...(p.risk
            ? [
                {
                  label: "Back-test",
                  value: `${formatPct(p.risk.defaultPct)} defaulted`,
                  tip: `Since Apr 2018: ${riskLine(p.risk)}.`,
                },
              ]
            : []),
          {
            label: "Stake account",
            value: shortAddress(p.stake.rewardAddress),
          },
        ]}
      />
      <h2 className="ps-label ps-events-h">History</h2>
      <ol className="ps-events">
        {p.events
          .filter((e) => e.type !== "vote")
          .map((e) => (
            <li key={e.txHash + e.type} className="num">
              <span>{eventText(e)}</span>
              <span className="ps-muted">{formatWhen(e.time, dayMs)}</span>
              <span className="ps-muted ps-mono">{e.txHash.slice(0, 8)}…</span>
            </li>
          ))}
      </ol>
    </details>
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

function LoanClock({
  p,
  now,
  config,
  side,
}: {
  p: PositionDetail;
  now: number;
  config: AppConfig;
  side: Side | null;
}) {
  const dayMs = config.dayMs;
  const s = stepsOf(p, p.events, side, now, dayMs);
  if (s === null) {
    const r = p.renewal;
    return (
      <Card className="ps-renew" aria-label="Renewal">
        <h2 className="ps-h2">
          Renews every {termWords(p.terms.termMs, dayMs)}
          <InfoTooltip label="renewal">
            No transaction is needed to renew. Without notice there is no due
            date and no repayment.
          </InfoTooltip>
        </h2>
        {r && (
          <LabelValues
            rows={[
              {
                label: "Renews on",
                value: formatWhen(r.nextPeriodEnd, dayMs),
              },
              {
                label: "Notice by",
                value: formatWhen(r.noticeBy - NOTICE_MARGIN_MS, dayMs),
                tip: "Notice by then ends it at the next renewal.",
              },
            ]}
          />
        )}
      </Card>
    );
  }
  const repayFrom = p.repayFrom ?? 0;
  const claimFrom = p.claimFrom ?? 0;
  const pct = `${String(Math.round(s.today * 1000) / 10)}%`;
  return (
    <Card className="ps-clock" aria-labelledby={`${p.id}-tl`}>
      <div className="ps-clock-head">
        <h2 id={`${p.id}-tl`} className="ps-h2">
          Timeline
        </h2>
        <Button
          size="sm"
          onClick={() => {
            downloadIcs({
              uid: p.id,
              from: repayFrom,
              to: claimFrom,
              now,
              title: `Repay ${formatToken(p.terms.principalAmount, config.principal.decimals, config.principal.ticker)}`,
            });
          }}
        >
          Add to calendar
        </Button>
      </div>
      <div
        className="ps-tl"
        role="img"
        aria-label={`Opened ${formatWhen(p.openedAt ?? 0, dayMs)}; repay from ${formatWhen(repayFrom, dayMs)}; due ${formatWhen(p.due ?? 0, dayMs)}; the lender may claim from ${formatWhen(claimFrom, dayMs)}`}
      >
        <span
          className="ps-tl-fill"
          style={{ width: `calc((100% - 16px) * ${String(s.today)})` }}
        />
        <span
          className="ps-tl-now"
          style={{ left: `calc(8px + (100% - 16px) * ${String(s.today)})` }}
        />
        <span className="ps-tl-today num" style={{ left: pct }}>
          Today · {formatWhen(now, dayMs).replace(/ \d{4}$/, "")}
        </span>
        {s.steps.map((st) => (
          <div
            key={st.label}
            className={`ps-step${st.done ? " ps-step--done" : ""}`}
          >
            <i />
            <b>{st.label}</b>
            <span className="num">{st.when}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function downloadIcs(props: {
  uid: string;
  from: number;
  to: number;
  title: string;
  now: number;
}) {
  const ics = repayIcs({
    ...props,
    description: `YieldLoan repay window: ${formatDate(props.from)} to ${formatDate(props.to)}.`,
  });
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "yieldloan-repay.ics";
  a.click();
  URL.revokeObjectURL(url);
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
    <Card className="ps-gauge" aria-label="Collateral">
      <div className="ps-clock-head">
        <h2 className="ps-h2">Collateral</h2>
        <span className={`ps-gauge-word ps-gauge-word--${tone} num`}>
          ADA worth {cover.toFixed(1)}× the loan
        </span>
      </div>
      <div
        className="ps-meter"
        role="meter"
        aria-label="Locked ADA value as a multiple of the loan"
        aria-valuemin={0}
        aria-valuemax={Number(max.toFixed(2))}
        aria-valuenow={Number(cover.toFixed(2))}
        aria-valuetext={`${cover.toFixed(1)} times the loan`}
      >
        <div
          className={`ps-meter-fill ps-meter-fill--${tone}`}
          style={{ width: `${String(at * 100)}%` }}
        />
        <div
          className="ps-meter-mark"
          style={{ left: `${String((1 / max) * 100)}%` }}
          aria-hidden="true"
        />
      </div>
      <p className="ps-muted ps-inline num">
        {formatAda(p.collateralLovelace, 0)} at 1 ADA ={" "}
        {price.adaPrice.toFixed(2)} {ticker}
        <InfoTooltip label="the gauge">
          The protocol's published price, for information only. The mark is 1×:
          below it the ADA is worth less than the repayment. Nothing is ever
          sold; there is no liquidation.
        </InfoTooltip>
      </p>
    </Card>
  );
}

type FormId = "setPayouts" | "transfer";

/** One button; a disabled one says why, next to it (INTERFACES.md 5). */
function ActionButton({
  a,
  p,
  sideKey,
  importance,
  wide = false,
  busy,
  label,
  note,
  expanded,
  onRun,
}: {
  a: ActionState;
  p: PositionDetail;
  sideKey: string;
  importance: Importance;
  wide?: boolean;
  busy: boolean;
  label?: string;
  note?: string | undefined;
  expanded?: boolean | undefined;
  onRun: () => void;
}) {
  const reasonId = `${p.id}-${sideKey}-${a.id}-why`;
  return (
    <div className={`ps-action${wide ? " ps-action--wide" : ""}`}>
      <Button
        importance={importance}
        wide={wide}
        disabled={!a.enabled || busy}
        aria-describedby={a.reason ? reasonId : undefined}
        aria-expanded={expanded}
        data-action={a.id}
        onClick={onRun}
      >
        {label ??
          (a.id === "close" && p.state === "offer"
            ? "Close offer"
            : ACTION_LABEL[a.id])}
      </Button>
      {note && a.enabled && (
        <span className="ps-note" aria-hidden="true">
          {note}
        </span>
      )}
      {a.reason && (
        <span id={reasonId} className="ps-reason">
          {a.reason}
        </span>
      )}
    </div>
  );
}

const NOTE: Partial<Record<ActionId, string>> = { transfer: "send or sell" };

/** The transaction each button starts; null for the in-page forms and the SDK-only actions. */
export function txActionOf(
  id: ActionId,
  p: PositionDetail,
  side: Side | null,
  price: PriceView | null,
): TxAction | null {
  switch (id) {
    case "take":
      return {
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
      };
    case "repay":
    case "claim":
    case "close":
    case "withdraw":
      return { kind: id, position: p };
    case "giveNotice":
      return { kind: "giveNotice", position: p, as: side ?? "lender" };
    // FUNDS-1: the forms' own sends; their wallet needs do not depend on the fields
    case "setPayouts":
      return {
        kind: "setPayouts",
        position: p,
        rewardsTo: null,
        proceedsTo: null,
      };
    case "transfer":
      return {
        kind: "transfer",
        position: p,
        side: side ?? "lender",
        unit: "",
        to: "",
      };
    case "changePool":
    case "changeVote":
      return null;
  }
}

/** FUNDS-1: an enabled button whose transaction the wallet cannot pay for is off, and says which asset. */
export function gateFunds(
  a: ActionState,
  tx: TxAction | null,
  funds: FundsState | null,
  units: Units,
): ActionState {
  if (!a.enabled || tx === null || funds === null) return a;
  const c = checkFunds(tx, funds);
  // a take without a fresh price opens the sheet, which prices it at signing
  return c.kind === "ok" || c.kind === "no-quote"
    ? a
    : { ...a, enabled: false, reason: fundsReason(c, units) };
}

function useRun(
  p: PositionDetail,
  side: Side | null,
  price: PriceView | null,
  open: (f: FormId) => void,
) {
  const { start } = useTx();
  return (id: ActionId) => {
    if (id === "setPayouts" || id === "transfer") {
      open(id);
      return;
    }
    const tx = txActionOf(id, p, side, price);
    if (tx) start(tx);
  };
}

function ActionList({
  side,
  acts,
  p,
  config,
  unit,
  price = null,
}: {
  side: Side | null;
  acts: ActionState[];
  p: PositionDetail;
  config: AppConfig;
  unit: string | null;
  price?: PriceView | null;
}) {
  const { start, pending } = useTx();
  const [form, setForm] = useState<FormId | null>(null);
  const busy = pending.has(p.id);
  const run = useRun(p, side, price, setForm);
  const solid = primaryAction(acts);
  const rank = (a: ActionState) => (a.id === solid ? 0 : a.enabled ? 1 : 2);
  const sorted = [...acts].sort((a, b) => rank(a) - rank(b));
  return (
    <>
      {busy && (
        <p className="ps-busy shimmer" role="status">
          Confirming a transaction…
        </p>
      )}
      <div className="ps-actions">
        {sorted.map((a) => (
          <ActionButton
            key={a.id}
            a={a}
            p={p}
            sideKey={side ?? "any"}
            importance={
              a.id === solid ? (a.id === "claim" ? "ink" : "primary") : "quiet"
            }
            wide
            busy={busy}
            note={NOTE[a.id]}
            expanded={NEEDS_FORM.has(a.id) ? form === a.id : undefined}
            onRun={() => {
              run(a.id);
            }}
          />
        ))}
      </div>
      {form === "setPayouts" && (
        <Sheet
          title="Change payouts"
          onClose={() => {
            setForm(null);
          }}
        >
          <PayoutsForm
            p={p}
            loanAddress={config.deployment.loan.address}
            onReview={(rewardsTo, proceedsTo) => {
              setForm(null);
              start({ kind: "setPayouts", position: p, rewardsTo, proceedsTo });
            }}
          />
        </Sheet>
      )}
      {form === "transfer" && side !== null && unit !== null && (
        <Sheet
          title={`Transfer ${side} side`}
          onClose={() => {
            setForm(null);
          }}
        >
          <TransferForm
            p={p}
            side={side}
            ticker={config.principal.ticker}
            decimals={config.principal.decimals}
            loanAddress={config.deployment.loan.address}
            onReview={(to) => {
              setForm(null);
              start({ kind: "transfer", position: p, side, unit, to });
            }}
          />
        </Sheet>
      )}
    </>
  );
}

function ActionsCard({
  title,
  region = false,
  ...rest
}: {
  title: string;
  /** a landmark of its own (anyone's actions); a side's card sits in the side's region */
  region?: boolean;
  side: Side | null;
  acts: ActionState[];
  p: PositionDetail;
  config: AppConfig;
  unit: string | null;
  price?: PriceView | null;
}) {
  if (rest.acts.length === 0) return null;
  const id = `${rest.p.id}-${rest.side ?? "any"}-acts`;
  return (
    <Card
      className="ps-act-card"
      {...(region
        ? { "aria-label": title }
        : { "aria-labelledby": id, role: "group" })}
    >
      <h2 id={id} className="ps-label">
        {title}
      </h2>
      <ActionList {...rest} />
    </Card>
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
      className="ps-form"
      aria-label="Change payouts"
      onSubmit={(e) => {
        e.preventDefault();
        if (rp === null && pp === null && !same)
          onReview(rewards.trim() || null, proceeds.trim() || null);
      }}
    >
      <AddressField
        label="Send rewards to"
        value={rewards}
        problem={rp}
        placeholder="Whoever holds the lender token"
        onChange={setRewards}
      />
      <AddressField
        label="Send repayments to"
        value={proceeds}
        problem={pp}
        placeholder="Whoever holds the lender token"
        onChange={setProceeds}
      />
      <p className="ps-muted">Empty pays the lender token holder.</p>
      <Button
        type="submit"
        importance="primary"
        wide
        disabled={rp !== null || pp !== null || same}
      >
        Review
      </Button>
    </form>
  );
}

function AddressField({
  label,
  value,
  problem,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  problem: string | null;
  placeholder: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="ps-field">
      <span>{label}</span>
      <input
        className={`ps-input${problem ? " ps-input--err" : ""}`}
        placeholder={placeholder}
        value={value}
        aria-invalid={problem !== null}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
      {problem && <span className="yl-errline">{problem}</span>}
    </label>
  );
}

function TransferForm({
  p,
  side,
  ticker,
  decimals,
  loanAddress,
  onReview,
}: {
  p: PositionDetail;
  side: Side;
  ticker: string;
  decimals: number;
  loanAddress: string;
  onReview: (to: string) => void;
}) {
  const [to, setTo] = useState("");
  const problem = to.trim() === "" ? null : addressProblem(to, loanAddress);
  const custom =
    side === "lender" &&
    (p.terms.rewardsTo !== null || p.terms.proceedsTo !== null);
  const principal = formatToken(p.terms.principalAmount, decimals, ticker);
  const moves: LabelValueRow[] =
    side === "lender"
      ? [
          { label: "You send", value: "1 lender token" },
          ...(p.terms.rewardsTo === null
            ? [
                {
                  label: "Rewards not withdrawn",
                  value: formatAda(p.stake.withdrawableLovelace),
                },
              ]
            : []),
          ...(p.state === "active"
            ? [{ label: "Repayment of", value: principal }]
            : []),
        ]
      : [
          { label: "You send", value: "1 borrower token" },
          { label: "Right to repay", value: principal },
          ...(p.collateralLovelace === null
            ? []
            : [
                {
                  label: "ADA you get back",
                  value: `${formatWhole(p.collateralLovelace, 6)} ADA`,
                },
              ]),
        ];
  return (
    <form
      className="ps-form"
      aria-label="Transfer"
      onSubmit={(e) => {
        e.preventDefault();
        if (to.trim() !== "" && problem === null) onReview(to.trim());
      }}
    >
      <div className="ps-tokenwell">
        <RoleToken side={side} />
        <div>
          <b>
            {side === "lender" ? "Lender side token" : "Borrower side token"}
          </b>
          <p className="ps-muted num">
            {refOf(p)} · {principal}
          </p>
        </div>
      </div>
      <p className="ps-muted">
        The new holder gets the {side} side at once.
        <InfoTooltip label="selling" align="end">
          Whoever holds the token holds the side. To sell, send it to the buyer,
          or list it on any Cardano marketplace yourself. A marketplace in the
          app is on the roadmap.
        </InfoTooltip>
      </p>
      <AddressField
        label="To address"
        value={to}
        problem={problem}
        placeholder="addr_test1…"
        onChange={setTo}
      />
      <LabelValues rows={moves} closed />
      <p className="ps-warn ps-warn--line">
        <WarnIcon />
        Sending it is permanent.
      </p>
      {custom && (
        <p className="ps-warn ps-warn--line">
          <WarnIcon />
          Custom payouts keep paying the old address.
          <InfoTooltip label="custom payouts" align="end">
            This position has a custom payout address. The new holder gets
            nothing from it until they change it.
          </InfoTooltip>
        </p>
      )}
      <Button
        type="submit"
        importance="primary"
        wide
        disabled={to.trim() === "" || problem !== null}
      >
        Review transfer
      </Button>
    </form>
  );
}
