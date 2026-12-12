import { useState } from "react";
import { Link } from "react-router";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useNow } from "../app/useNow";
import { useWallet } from "../app/wallet";
import borrowerMark from "../assets/brand/borrower.svg";
import lenderMark from "../assets/brand/lender.svg";
import { Button } from "../components/Button";
import { Card as Panel } from "../components/Card";
import { Dot, FilterChip, StatusChip } from "../components/Chip";
import { CountUp } from "../components/CountUp";
import { InfoTooltip } from "../components/InfoTooltip";
import { Ribbon } from "../components/Ribbon";
import { SegmentedControl } from "../components/SegmentedControl";
import { Load, Skeleton } from "../components/ui";
import type { AppConfig } from "../lib/api/schemas";
import {
  formatAda,
  formatWhen,
  formatWhole,
  shortAddress,
} from "../lib/format";
import {
  cardsOf,
  faceOf,
  FILTERS,
  matches,
  needLine,
  needsYou,
  sortCards,
  SORTS,
  totalsOf,
  type Card,
  type Filter,
  type PortfolioCtx,
  type Sort,
} from "../lib/portfolio";
import type { Side } from "../lib/position";
import "./Portfolio.css";

export default function Portfolio() {
  const { wallet, open } = useWallet();
  const config = useConfig();
  return (
    <div className="pf">
      {!wallet ? (
        <>
          <h1 className="pf-h1">Portfolio</h1>
          <Panel className="pf-empty">
            <p>Connect your wallet to see your loans and offers.</p>
            <Button importance="primary" onClick={open}>
              Connect wallet
            </Button>
          </Panel>
        </>
      ) : (
        <Load
          value={config}
          skeleton={
            <>
              <h1 className="pf-h1">Portfolio</h1>
              <Skeleton lines={6} height={40} />
            </>
          }
        >
          {(c) => <PortfolioBody address={wallet.address} config={c} />}
        </Load>
      )}
    </div>
  );
}

/** The role token (frame Portfolio): ultramarine for the lender side, porcelain for the borrower. */
export function RoleToken({
  side,
  big = false,
}: {
  side: Side;
  big?: boolean;
}) {
  return (
    <span className={`yl-tok yl-tok--${side}${big ? " yl-tok--big" : ""}`}>
      <img src={side === "lender" ? lenderMark : borrowerMark} alt="" />
    </span>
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
  const ctx: PortfolioCtx = { now, dayMs: config.dayMs, ticker, decimals };
  return (
    <Load
      value={data}
      skeleton={
        <>
          <h1 className="pf-h1">Portfolio</h1>
          <Skeleton lines={6} height={40} label="Loading your positions" />
        </>
      }
    >
      {({ items, syncing }) => {
        if (items.length === 0) {
          return (
            <>
              <h1 className="pf-h1">Portfolio</h1>
              <Panel className="pf-empty">
                <p>No positions yet.</p>
                <div className="pf-row">
                  <Link className="yl-btn yl-btn--primary" to="/">
                    Browse offers
                  </Link>
                  <Link className="yl-btn yl-btn--quiet" to="/lend">
                    Post an offer
                  </Link>
                </div>
              </Panel>
            </>
          );
        }
        const cards = cardsOf(items, ctx);
        const t = totalsOf(items, now);
        return (
          <>
            <div className="pf-top">
              <h1 className="pf-h1">Portfolio</h1>
              <dl className="pf-totals" aria-label="Totals">
                <div>
                  <dt>Lent</dt>
                  <dd>
                    <span className="pf-stat num">
                      {formatWhole(t.lent, decimals)}
                    </span>{" "}
                    <span className="pf-stat-unit">{ticker}</span>
                  </dd>
                </div>
                <div>
                  <dt>Borrowed</dt>
                  <dd>
                    <span className="pf-stat num">
                      {formatWhole(t.borrowed, decimals)}
                    </span>{" "}
                    <span className="pf-stat-unit">{ticker}</span>
                  </dd>
                </div>
                {t.rewards > 0n && (
                  <div>
                    <dt>
                      Rewards so far
                      <InfoTooltip label="rewards">
                        Realised ADA staking rewards across your lender
                        positions. Not an estimate.
                      </InfoTooltip>
                    </dt>
                    <dd>
                      <CountUp
                        className="pf-stat num"
                        value={t.rewards}
                        from={0n}
                        duration={900}
                        format={(n) => formatAda(n).replace(/ ADA$/, "")}
                      />{" "}
                      <span className="pf-stat-unit">ADA</span>
                    </dd>
                  </div>
                )}
                {t.next !== null && (
                  <div>
                    <dt>
                      Next repayment
                      <InfoTooltip label="next repayment" align="end">
                        When the next repay window of your loans opens.
                      </InfoTooltip>
                    </dt>
                    <dd>
                      <span className="pf-stat pf-stat--date num">
                        {formatWhen(t.next, config.dayMs)}
                      </span>
                    </dd>
                  </div>
                )}
              </dl>
            </div>
            {syncing && (
              <p className="pf-sync" role="status">
                Catching up with the chain.
                <InfoTooltip label="syncing">
                  A recent change may take a minute to show.
                </InfoTooltip>
              </p>
            )}
            <NeedsYou cards={needsYou(cards)} ctx={ctx} />
            <Positions cards={cards} ctx={ctx} />
          </>
        );
      }}
    </Load>
  );
}

/** Needs you: one row per token to act on, its one solid action (Repay; Claim the ADA in ink). */
function NeedsYou({ cards, ctx }: { cards: Card[]; ctx: PortfolioCtx }) {
  const { pending } = useTx();
  if (cards.length === 0) return null;
  return (
    <section className="pf-need" aria-labelledby="pf-need-h">
      <h2 id="pf-need-h" className="pf-h2">
        <Dot />
        Needs you <span className="pf-count num">{cards.length}</span>
      </h2>
      <div className="pf-need-grid">
        {cards.map((c) => {
          const v = c.item.position;
          const claim = c.item.side === "lender" && c.phase === "claimable";
          const repay = c.item.side === "borrower";
          const busy = pending.has(v.id);
          return (
            <Panel
              as="article"
              key={c.item.unit}
              className="pf-need-row"
              aria-label={`${c.item.side} token, ${c.status.headline}`}
              data-position-id={v.id}
            >
              <RoleToken side={c.item.side} />
              <div className="pf-need-text">
                <p className="pf-need-head num">{c.status.headline}</p>
                <p className="pf-need-sub num">{needLine(c, ctx)}</p>
              </div>
              {busy ? (
                <span className="pf-pending">Pending</span>
              ) : (
                <Link
                  className={`yl-btn yl-btn--sm ${claim ? "yl-btn--ink" : repay ? "yl-btn--primary" : "yl-btn--primary"}`}
                  to={`/positions/${v.id}`}
                >
                  {claim ? "Claim the ADA" : repay ? "Repay" : "Close"}
                  <span className="sr-only">
                    : {c.status.headline}, {c.item.side} side
                  </span>
                </Link>
              )}
            </Panel>
          );
        })}
      </div>
    </section>
  );
}

function Positions({ cards, ctx }: { cards: Card[]; ctx: PortfolioCtx }) {
  const lending = cards.filter((c) => c.item.side === "lender");
  const borrowing = cards.filter((c) => c.item.side === "borrower");
  const both = lending.length > 0 && borrowing.length > 0;
  const [picked, setPicked] = useState<Side>(
    lending.length > 0 ? "lender" : "borrower",
  );
  const side: Side = both ? picked : lending.length > 0 ? "lender" : "borrower";
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("urgent");
  const mine = side === "lender" ? lending : borrowing;
  const shown = sortCards(
    mine.filter((c) => matches(c, filter)),
    sort,
  );
  return (
    <section className="pf-list" aria-labelledby="pf-list-h">
      <h2 id="pf-list-h" className="sr-only">
        Positions
      </h2>
      <div className="pf-tools">
        {both && (
          <SegmentedControl<Side>
            label="Side"
            className="pf-side"
            value={side}
            onChange={(s) => {
              setPicked(s);
              setFilter("all");
            }}
            options={[
              { value: "lender", label: "Lending", count: lending.length },
              {
                value: "borrower",
                label: "Borrowing",
                count: borrowing.length,
              },
            ]}
          />
        )}
        <div className="pf-filters" role="group" aria-label="Status">
          {FILTERS.map((f) => (
            <FilterChip
              key={f.value}
              pressed={filter === f.value}
              count={mine.filter((c) => matches(c, f.value)).length}
              onClick={() => {
                setFilter(f.value);
              }}
            >
              {f.label}
            </FilterChip>
          ))}
        </div>
        <label className="pf-sort">
          Sort
          <select
            className="yl-select"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
            }}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        key={`${side}-${filter}-${sort}`}
        className="pf-grid yl-rise"
        aria-label={side === "lender" ? "Lending" : "Borrowing"}
        role="list"
      >
        {shown.map((c) => (
          <div role="listitem" key={c.item.unit} className="pf-cell">
            <PositionCard card={c} ctx={ctx} />
          </div>
        ))}
      </div>
      {shown.length === 0 && <p className="pf-none">Nothing here yet.</p>}
    </section>
  );
}

/** One token held (frame Portfolio): side, reference, chip, one big figure, two rows. */
export function PositionCard({ card, ctx }: { card: Card; ctx: PortfolioCtx }) {
  const { item } = card;
  const v = item.position;
  const pending = useTx().pending.has(v.id);
  const f = faceOf(card, ctx);
  const custom =
    item.side === "lender" &&
    (v.terms.rewardsTo !== null || v.terms.proceedsTo !== null);
  return (
    <Panel
      as="article"
      lift
      className={`pf-card${pending ? " shimmer" : ""}`}
      aria-label={`${item.side} token, ${pending ? "Pending" : f.chip.word}`}
      data-position-id={v.id}
    >
      <div className="pf-card-top">
        <RoleToken side={item.side} />
        <div>
          <Link className="pf-card-link" to={`/positions/${v.id}`}>
            {f.role}
            <span className="sr-only">
              : {f.big} {f.unit}
            </span>
          </Link>
          <p className="pf-card-ref">{f.ref}</p>
        </div>
        <span className="pf-card-chip">
          {pending ? (
            <StatusChip tone="offer">Pending</StatusChip>
          ) : (
            <StatusChip tone={f.chip.tone}>{f.chip.word}</StatusChip>
          )}
        </span>
      </div>
      <p className="pf-card-fig">
        <span className="yl-fig num">{f.big}</span>{" "}
        <span className="yl-unit">{f.unit}</span>
      </p>
      {f.rows.length > 0 && (
        <dl className="yl-kvs pf-card-rows">
          {f.rows.map((r) => (
            <div className="yl-kv" key={r.label}>
              <dt>{r.label}</dt>
              <dd className={`num${r.tone ? ` yl-kv--${r.tone}` : ""}`}>
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {custom && (
        <p className="pf-card-warn">
          <span>A transfer keeps paying the old address.</span>
          <InfoTooltip label="custom payouts" align="end">
            {customPayoutsTip(v.terms.rewardsTo, v.terms.proceedsTo)}
          </InfoTooltip>
        </p>
      )}
      {f.flow && (
        <div className="pf-card-ribbon" aria-hidden="true">
          <Ribbon height={44} strokeWidth={2.2} flow />
        </div>
      )}
    </Panel>
  );
}

/** Where custom payouts go; they keep paying the old address after a transfer (spec 5). */
export function customPayoutsTip(
  rewardsTo: string | null,
  proceedsTo: string | null,
): string {
  const parts = [
    ...(rewardsTo === null ? [] : [`Rewards to ${shortAddress(rewardsTo)}`]),
    ...(proceedsTo === null
      ? []
      : [`repayments to ${shortAddress(proceedsTo)}`]),
  ];
  const list = parts.join("; ");
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}. If you transfer this token, it keeps paying the old address until the new holder changes it.`;
}
