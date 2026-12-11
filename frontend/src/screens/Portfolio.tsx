import { Link } from "react-router";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useNow } from "../app/useNow";
import { useWallet } from "../app/wallet";
import { CancelOffer } from "../components/CancelOffer";
import { CalendarButton } from "../components/TxSheet";
import { Load, Pill, Skeleton } from "../components/ui";
import type { AppConfig, LoanView, OfferView } from "../lib/api/schemas";
import {
  formatDate,
  formatDayMonth,
  formatDateRange,
  formatIn,
  formatLeft,
  formatUnits,
  formatWhole,
} from "../lib/format";
import { coverRatio, healthOf } from "../lib/loan";
import {
  nextWindow,
  portfolioSections,
  timelinePos,
  type Card,
  type LoanPhase,
} from "../lib/portfolio";
import { termLabel } from "../lib/terms";

export default function Portfolio() {
  const { wallet, open } = useWallet();
  const config = useConfig();
  return (
    <>
      <h1 className="display h-page">Portfolio</h1>
      {!wallet ? (
        <section className="card empty">
          <p>Connect your wallet to see your loans and offers.</p>
          <button type="button" className="btn btn-primary" onClick={open}>
            Connect wallet
          </button>
        </section>
      ) : (
        <Load value={config} skeleton={<Skeleton lines={6} height={40} />}>
          {(c) => <PortfolioBody address={wallet.address} config={c} />}
        </Load>
      )}
    </>
  );
}

function PortfolioBody({
  address,
  config,
}: {
  address: string;
  config: AppConfig;
}) {
  const now = useNow();
  const loans = useApi((a) => a.loans(address), `loans:${address}`, {
    pollMs: 20_000,
  });
  const offers = useApi(
    (a) => a.offers({ lender: address }),
    `offers:lender:${address}`,
    { pollMs: 20_000 },
  );
  const both =
    loans.state === "ready" && offers.state === "ready"
      ? {
          state: "ready" as const,
          data: { ...loans.data, offers: offers.data.offers },
        }
      : loans.state === "error"
        ? loans
        : offers.state === "error"
          ? offers
          : { state: "loading" as const };
  return (
    <Load
      value={both}
      skeleton={<Skeleton lines={6} height={40} label="Loading your loans" />}
    >
      {(d) => {
        const s = portfolioSections(d, now);
        const loanCount = d.asBorrower.length + d.asLender.length;
        const openOffers = d.offers.length;
        if (loanCount === 0 && openOffers === 0) {
          return (
            <section className="card empty">
              <p>No loans yet.</p>
              <Link className="btn btn-primary" to="/">
                Browse offers
              </Link>
            </section>
          );
        }
        const next = nextWindow(d.asBorrower, now);
        return (
          <>
            <p className="lede page-sub num">
              {loanCount} loan{loanCount === 1 ? "" : "s"}
              {openOffers > 0 &&
                ` · ${String(openOffers)} open offer${openOffers === 1 ? "" : "s"}`}
              {next !== null &&
                ` · next repay window opens ${formatDayMonth(next)}`}
            </p>
            <Section
              title="Needs action"
              cards={s.needsAction}
              config={config}
              now={now}
              grid
            />
            <Section
              title="Borrowing"
              cards={s.borrowing}
              config={config}
              now={now}
            />
            <Section
              title="Lending"
              cards={s.lending}
              config={config}
              now={now}
            />
            {s.history.length > 0 && (
              <details className="card history">
                <summary className="display">
                  History · {s.history.length}
                </summary>
                <ul>
                  {s.history.map((c) => (
                    <li key={cardKey(c)} className="muted num">
                      {historyLine(c, config)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        );
      }}
    </Load>
  );
}

const cardKey = (c: Card) => (c.kind === "offer" ? c.offer.name : c.loan.name);

function historyLine(c: Card, config: AppConfig): string {
  if (c.kind === "offer") return "";
  const tok = `${formatWhole(c.loan.principalAmount, config.principal.decimals)} ${config.principal.ticker}`;
  const ada = `${formatWhole(c.loan.collateralLovelace, 6)} ADA`;
  if (c.phase === "repaid") {
    return c.kind === "borrow"
      ? `Repaid ${tok} · got ${ada} back`
      : `Lent ${tok} · repaid`;
  }
  return c.kind === "borrow"
    ? `Not repaid · ${ada} went to the lender`
    : `Not repaid · claimed ${ada}`;
}

function Section({
  title,
  cards,
  config,
  now,
  grid = false,
}: {
  title: string;
  cards: Card[];
  config: AppConfig;
  now: number;
  grid?: boolean;
}) {
  if (cards.length === 0) return null;
  return (
    <section className="stack" aria-label={title}>
      <h2 className="display">{title}</h2>
      <div className={grid ? "card-grid" : "stack"}>
        {cards.map((c) => (
          <CardView key={cardKey(c)} card={c} config={config} now={now} />
        ))}
      </div>
    </section>
  );
}

function CardView({
  card,
  config,
  now,
}: {
  card: Card;
  config: AppConfig;
  now: number;
}) {
  switch (card.kind) {
    case "borrow":
      return (
        <BorrowCard
          loan={card.loan}
          phase={card.phase}
          config={config}
          now={now}
        />
      );
    case "lend":
      return <LendCard loan={card.loan} phase={card.phase} config={config} />;
    case "offer":
      return (
        <OfferCard
          offer={card.offer}
          expired={card.expired}
          config={config}
          now={now}
        />
      );
  }
}

function usePending(name: string): boolean {
  return useTx().pending.has(name);
}

const HEALTH_TEXT = {
  comfortable: "Comfortable",
  tight: "Tight",
  "under-water": "Under water",
} as const;

function BorrowCard({
  loan,
  phase,
  config,
  now,
}: {
  loan: LoanView;
  phase: LoanPhase;
  config: AppConfig;
  now: number;
}) {
  const { start } = useTx();
  const pending = usePending(loan.name);
  const { decimals, ticker } = config.principal;
  const repay = `${formatUnits(loan.repayAmount, decimals)} ${ticker}`;
  const ada = `${formatWhole(loan.collateralLovelace, 6)} ADA`;
  const ratio =
    config.adaUsd === null
      ? null
      : coverRatio(
          loan.collateralLovelace,
          config.adaUsd,
          loan.repayAmount,
          decimals,
        );
  const health = ratio === null ? null : healthOf(ratio);
  if (phase === "window-open") {
    return (
      <article
        className={`card loan-card loan-card--action ring${pending ? " shimmer" : ""}`}
      >
        <div className="card-top">
          <span className="tag-caps">BORROWING</span>
          <span className="accent-text strong num">
            Window open · {formatLeft(loan.defaultFrom, now)} left
          </span>
        </div>
        <div className="display num card-title">Repay {repay}</div>
        <p className="muted num">
          Get your {ada} back. Window closes {formatDate(loan.defaultFrom)}.
        </p>
        {pending ? (
          <Pill tone="neutral">Pending</Pill>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => {
              start({ kind: "repay", loan });
            }}
          >
            Repay {repay}
          </button>
        )}
      </article>
    );
  }
  const t = timelinePos(loan, now);
  return (
    <article className={`card loan-card${pending ? " shimmer" : ""}`}>
      <div className="card-top">
        <span className="display num card-sub">
          {formatWhole(loan.principalAmount, decimals)} {ticker}{" "}
          <span className="muted">against {ada}</span>
        </span>
        {health && ratio !== null && (
          <span className={`strong health health--${health}`}>
            {HEALTH_TEXT[health]}: ADA worth {ratio.toFixed(1)}× the debt
          </span>
        )}
      </div>
      <div
        className="timeline"
        role="img"
        aria-label={`Loan timeline: repay window ${formatDateRange(loan.repayFrom, loan.defaultFrom)}, today is ${formatDate(now)}`}
      >
        <div className="timeline-bar">
          <div
            className="timeline-done"
            style={{ width: `${String(t.today * 100)}%` }}
          />
          <div
            className="timeline-window"
            style={{ left: `${String(t.window * 100)}%` }}
          />
          <div
            className="timeline-today"
            style={{ left: `${String(t.today * 100)}%` }}
          />
        </div>
        <div className="timeline-labels small muted num">
          <span>{formatDayMonth(t.start)}</span>
          <span
            className="timeline-today-label"
            aria-hidden="true"
            style={{
              left: `${String(Math.min(0.75, Math.max(0.1, t.today)) * 100)}%`,
            }}
          >
            today
          </span>
          <span>Repay {formatDateRange(loan.repayFrom, loan.defaultFrom)}</span>
        </div>
      </div>
      {pending ? (
        <Pill tone="neutral">Pending</Pill>
      ) : phase === "before-window" ? (
        <div className="row-actions">
          <button type="button" className="btn btn-secondary" disabled>
            Repay opens {formatDayMonth(loan.repayFrom)}
          </button>
          <CalendarButton
            uid={loan.name}
            from={loan.repayFrom}
            to={loan.defaultFrom}
            title={`Repay ${repay}`}
            now={now}
          />
          <span className="muted num">
            Repay window opens {formatIn(loan.repayFrom, now)}
          </span>
        </div>
      ) : phase === "closing" ? (
        <p className="warn-text strong">
          The window is closing. It's too late to send a repayment safely.
        </p>
      ) : (
        <p className="danger-text strong">
          Window closed. The lender can claim your ADA.
        </p>
      )}
    </article>
  );
}

function LendCard({
  loan,
  phase,
  config,
}: {
  loan: LoanView;
  phase: LoanPhase;
  config: AppConfig;
}) {
  const { start } = useTx();
  const pending = usePending(loan.name);
  const { decimals, ticker } = config.principal;
  const ada = `${formatWhole(loan.collateralLovelace, 6)} ADA`;
  if (phase === "claimable") {
    return (
      <article
        className={`card loan-card loan-card--danger${pending ? " shimmer" : ""}`}
      >
        <div className="card-top">
          <span className="tag-caps">LENDING</span>
          <span className="danger-text strong">Not repaid</span>
        </div>
        <div className="display num card-title">Claim {ada}</div>
        <p className="muted num">
          The borrower didn't repay {formatUnits(loan.repayAmount, decimals)}{" "}
          {ticker} by {formatDate(loan.defaultFrom)}. The ADA is yours to claim.
        </p>
        {pending ? (
          <Pill tone="neutral">Pending</Pill>
        ) : (
          <button
            type="button"
            className="btn btn-danger btn-lg"
            onClick={() => {
              start({ kind: "claimDefault", loan });
            }}
          >
            Claim {ada}
          </button>
        )}
      </article>
    );
  }
  return (
    <article className={`card loan-card${pending ? " shimmer" : ""}`}>
      <div className="card-top">
        <span className="display num card-sub">
          {formatWhole(loan.principalAmount, decimals)} {ticker} lent{" "}
          <span className="muted">
            · {termLabel(loan.durationMs)} · due{" "}
            {formatDayMonth(loan.defaultFrom)}
          </span>
        </span>
        <Pill tone="reward">
          +{formatUnits(loan.rewardsEarnedLovelace, 6, 1)} ADA rewards so far
        </Pill>
      </div>
      {pending && <Pill tone="neutral">Pending</Pill>}
    </article>
  );
}

function OfferCard({
  offer,
  expired,
  config,
  now,
}: {
  offer: OfferView;
  expired: boolean;
  config: AppConfig;
  now: number;
}) {
  const { decimals, ticker } = config.principal;
  const amt = `${formatWhole(offer.principalAmount, decimals)} ${ticker}`;
  return (
    <article className="card offer-line">
      <span className="num">
        <b>
          {expired ? "Expired offer" : "Open offer"} · {amt}
        </b>{" "}
        · {termLabel(offer.durationMs)} ·{" "}
        {offer.loanSizePct === null
          ? "—"
          : `${String(Math.round(offer.loanSizePct))}%`}
        {!expired &&
          offer.expiresAt !== null &&
          ` · expires in ${formatLeft(offer.expiresAt, now)}`}
      </span>
      <CancelOffer offer={offer} amount={amt} />
    </article>
  );
}
