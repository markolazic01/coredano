import { Link } from "react-router";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useNow } from "../app/useNow";
import { useWallet } from "../app/wallet";
import {
  Countdown,
  Load,
  Notices,
  Pill,
  Skeleton,
  pillTone,
} from "../components/ui";
import type { AppConfig } from "../lib/api/schemas";
import {
  formatAda,
  formatWhen,
  formatWhole,
  shortAddress,
} from "../lib/format";
import { ratioText } from "../lib/loan";
import {
  lenderRewards,
  nextRepayment,
  portfolioSections,
  type Card,
} from "../lib/portfolio";
import { noticesOf } from "../lib/position";
import { termChip } from "../lib/terms";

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
  const data = useApi((a) => a.portfolio([address]), `portfolio:${address}`, {
    pollMs: 20_000,
  });
  const { decimals, ticker } = config.principal;
  return (
    <Load
      value={data}
      skeleton={
        <Skeleton lines={6} height={40} label="Loading your positions" />
      }
    >
      {({ items, syncing }) => {
        if (items.length === 0) {
          return (
            <section className="card empty">
              <p>No positions yet. Borrow against your ADA, or lend tUSDC.</p>
              <div className="row-actions">
                <Link className="btn btn-primary" to="/">
                  Browse offers
                </Link>
                <Link className="btn btn-secondary" to="/lend">
                  Post an offer
                </Link>
              </div>
            </section>
          );
        }
        const s = portfolioSections(items, {
          now,
          dayMs: config.dayMs,
          ticker,
          decimals,
        });
        const next = nextRepayment(items, now);
        const lent = items.filter((i) => i.side === "lender").length;
        const borrowed = items.length - lent;
        const rewards = lenderRewards(items);
        return (
          <>
            <p className="lede page-sub num">
              {lent} lender token{lent === 1 ? "" : "s"} · {borrowed} borrower
              token
              {borrowed === 1 ? "" : "s"}
              {rewards > 0n && ` · ${formatAda(rewards, 1)} rewards so far`}
              {next !== null &&
                ` · next repayment opens ${formatWhen(next, config.dayMs)}`}
            </p>
            {syncing && (
              <p className="muted small" role="status">
                Catching up with the chain; a recent change may take a minute to
                show.
              </p>
            )}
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
              grid
            />
            <Section
              title="Lending"
              cards={s.lending}
              config={config}
              now={now}
              grid
            />
            <Section
              title="Offers waiting for a borrower"
              cards={s.waiting}
              config={config}
              now={now}
              grid
            />
            <Section
              title="Settled"
              cards={s.done}
              config={config}
              now={now}
              grid
            />
          </>
        );
      }}
    </Load>
  );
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
          <PositionCard key={c.item.unit} card={c} config={config} now={now} />
        ))}
      </div>
    </section>
  );
}

/** One token held: its side, state, next date and rewards (spec 7, Portfolio). */
export function PositionCard({
  card,
  config,
  now,
}: {
  card: Card;
  config: AppConfig;
  now: number;
}) {
  const { item, status } = card;
  const v = item.position;
  const pending = useTx().pending.has(v.id);
  const { decimals, ticker } = config.principal;
  const custom =
    item.side === "lender" &&
    (v.terms.rewardsTo !== null || v.terms.proceedsTo !== null);
  const tone = status.tone;
  const cls =
    tone === "danger" && status.urgent
      ? " loan-card--danger"
      : status.urgent
        ? " loan-card--action ring"
        : "";
  return (
    <article
      className={`card loan-card${cls}${pending ? " shimmer" : ""}`}
      aria-label={`${item.side} token, ${status.pill}`}
      data-position-id={v.id}
    >
      <div className="card-top">
        <span className="tag-caps">
          {item.side === "lender" ? "LENDER TOKEN" : "BORROWER TOKEN"}
        </span>
        <Pill tone={pillTone(tone)}>{pending ? "Pending" : status.pill}</Pill>
      </div>
      <div className="display num card-sub">
        {formatWhole(v.terms.principalAmount, decimals)} {ticker}{" "}
        <span className="muted">
          · {termChip(v.terms.termMs, config.dayMs)} ·{" "}
          {ratioText(v.terms.ratioBps)}
        </span>
      </div>
      <p className="card-headline">{status.headline}</p>
      <p className="muted small">{status.detail}</p>
      <div className="card-meta">
        {status.next && (
          <Countdown at={status.next.at} now={now} label={status.next.label} />
        )}
        {item.side === "lender" && v.stake.earnedLovelace > 0n && (
          <Pill tone="reward">
            +{formatAda(v.stake.earnedLovelace, 1)} rewards so far
          </Pill>
        )}
      </div>
      <Notices
        list={noticesOf(v, now, config.dayMs).filter(
          (n) => n.text !== status.pill,
        )}
      />
      {custom && (
        <p className="well well--warn small">
          Custom payouts:{" "}
          {v.terms.rewardsTo !== null &&
            `rewards to ${shortAddress(v.terms.rewardsTo)}`}
          {v.terms.rewardsTo !== null && v.terms.proceedsTo !== null && "; "}
          {v.terms.proceedsTo !== null &&
            `repayments to ${shortAddress(v.terms.proceedsTo)}`}
          . If you transfer this token, it keeps paying the old address until
          the new holder changes it.
        </p>
      )}
      <div className="row-actions">
        <Link
          className={status.urgent ? "btn btn-primary" : "btn btn-secondary"}
          to={`/positions/${v.id}`}
        >
          {status.urgent ? "Open and act" : "Open"}
          <span className="sr-only">
            : {formatWhole(v.terms.principalAmount, decimals)} {ticker}{" "}
            {item.side} position
          </span>
        </Link>
      </div>
    </article>
  );
}
