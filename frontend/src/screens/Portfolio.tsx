import { usePortfolio } from "../app/usePortfolio";
import { useState } from "react";
import { Link } from "react-router";
import { useTx } from "../app/txContext";
import { useConfig } from "../app/useMarket";
import type { TxAction } from "../lib/tx/summary";
import { checkFunds, fundsReason } from "../lib/wallet/needs";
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
import { Select } from "../components/Select";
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
  groupOf,
  matches,
  needLine,
  needAction,
  needsYou,
  sortCards,
  SORTS,
  totalsOf,
  type Card,
  type Filter,
  type PortfolioCtx,
  type Sort,
} from "../lib/portfolio";
import { ACTION_LABEL, type Side } from "../lib/position";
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
  const data = usePortfolio(address);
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
      {({ items }) => {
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
            <NeedsYou cards={needsYou(cards, ctx)} ctx={ctx} />
            <Positions cards={cards} ctx={ctx} />
          </>
        );
      }}
    </Load>
  );
}

function NeedsYou({ cards, ctx }: { cards: Card[]; ctx: PortfolioCtx }) {
  const { pending } = useTx();
  const { funds } = useWallet();
  const config = useConfig();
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
          const action = needAction(c, ctx);
          const claim = action === "claim";
          const busy = pending.has(v.id);
          const tx: TxAction | null =
            action === "repay" ||
            action === "claim" ||
            action === "close" ||
            action === "withdraw"
              ? { kind: action, position: v }
              : action === "giveNotice"
                ? { kind: "giveNotice", position: v, as: c.item.side }
                : null;
          const fc = tx && funds ? checkFunds(tx, funds) : null;
          // FUNDS-1: the card says so before the position page's button does
          const short =
            fc && config.state === "ready"
              ? fundsReason(fc, config.data.principal)
              : null;
          return (
            <Panel
              as="article"
              key={c.item.unit}
              className="pf-need-row"
              aria-label={`${c.item.side} token, ${c.status.headline}`}
              data-needs-id={v.id}
            >
              <RoleToken side={c.item.side} />
              <div className="pf-need-text">
                <p className="pf-need-head num">{c.status.headline}</p>
                <p className="pf-need-sub num">{needLine(c, ctx)}</p>
                {short && fc?.kind !== "checking" && (
                  <p className="pf-need-sub pf-need-short">{short}</p>
                )}
              </div>
              {busy ? (
                <span className="pf-pending">Pending</span>
              ) : (
                <Link
                  className={`yl-btn yl-btn--sm ${claim ? "yl-btn--ink" : "yl-btn--primary"}`}
                  to={`/positions/${v.id}`}
                >
                  {action === null ? "Open" : ACTION_LABEL[action]}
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
        <div className="pf-sort">
          <span aria-hidden="true">Sort</span>
          <Select<Sort>
            label="Sort"
            size="sm"
            value={sort}
            onChange={setSort}
            options={SORTS}
          />
        </div>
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

export function PositionCard({ card, ctx }: { card: Card; ctx: PortfolioCtx }) {
  const { item } = card;
  const v = item.position;
  const pending = useTx().pending.has(v.id);
  const f = faceOf(card, ctx);
  // Only while a transfer could still matter: an ended position has nothing left to pay.
  const custom =
    item.side === "lender" &&
    groupOf(card) !== "ended" &&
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
