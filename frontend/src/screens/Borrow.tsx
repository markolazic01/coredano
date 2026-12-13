import { useState } from "react";
import { Link } from "react-router";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useAdaHistory } from "../app/useAdaHistory";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { AdaPriceSheet } from "../components/AdaPriceSheet";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { FaucetNudge } from "../components/Faucet";
import { InfoTooltip } from "../components/InfoTooltip";
import { LabelValues } from "../components/LabelValue";
import { RiskMeter } from "../components/RiskMeter";
import { SegmentedControl } from "../components/SegmentedControl";
import { Sparkline } from "../components/Sparkline";
import { Load, Skeleton } from "../components/ui";
import type { AppConfig, OfferRow, PriceView } from "../lib/api/schemas";
import { formatLeft, formatWhen, formatWhole } from "../lib/format";
import { ratioText, riskLine } from "../lib/loan";
import {
  adaCeil,
  APP_MIN_COLLATERAL_LOVELACE,
  buildBook,
  maxBorrow,
  type BookRow,
  type Fillability,
} from "../lib/offerBook";
import { compressedDays, END_TEXT, termChip, termWords } from "../lib/terms";
import "./Borrow.css";

type Term = number | "any";

export default function Borrow() {
  const config = useConfig();
  const [termDays, setTermDays] = useState<Term>("any");
  return (
    <div className="borrow">
      <div className="borrow-head">
        <div className="borrow-intro">
          <h1 className="borrow-title">Borrow against your ADA</h1>
          <p className="muted">
            No interest. No liquidation. Repay in the window and your ADA comes
            back.
          </p>
        </div>
        {config.state === "ready" && (
          <SegmentedControl<Term>
            label="Term"
            className="borrow-terms"
            options={[
              { value: "any", label: "All" },
              ...config.data.presets.termDays.map((d) => ({
                value: d,
                label: termChip(d * config.data.dayMs, config.data.dayMs),
              })),
            ]}
            value={termDays}
            onChange={setTermDays}
          />
        )}
      </div>
      <Load value={config} skeleton={<Skeleton lines={8} height={28} />}>
        {(c) => (
          <BorrowBody
            config={c}
            termDays={termDays}
            setTermDays={setTermDays}
          />
        )}
      </Load>
    </div>
  );
}

function BorrowBody({
  config,
  termDays,
  setTermDays,
}: {
  config: AppConfig;
  termDays: Term;
  setTermDays: (t: Term) => void;
}) {
  const { now } = useDeps();
  const { wallet, funds, machine } = useWallet();
  const { start, pending, state } = useTx();
  const offers = useApi((a) => a.offers(), "offers", { pollMs: 20_000 });
  const fundsReady = funds?.state === "ready" ? funds.data : null;
  const issue = machine.kind === "connected" ? machine.issue : null;
  const price = offers.state === "ready" ? offers.data.price : null;
  const reviewing =
    state.sheet.kind !== "closed" && state.sheet.action.kind === "take"
      ? state.sheet.action.offer.id
      : null;

  return (
    <>
      {compressedDays(config.dayMs) && (
        <p className="small muted borrow-devnet">
          1 day = 1 minute on the devnet.
        </p>
      )}
      <div className="borrow-grid">
        <Card className="borrow-offers" aria-label="Offers">
          <Load
            value={offers}
            skeleton={<Skeleton lines={6} height={36} label="Loading offers" />}
          >
            {({ offers: list, price: p }) => {
              if (list.length === 0) {
                return (
                  <div className="borrow-empty">
                    <p className="borrow-empty-title">No offers yet</p>
                    <p className="borrow-empty-sub">
                      Lenders post offers here.
                    </p>
                    <Link className="borrow-empty-link" to="/lend">
                      Be the first lender →
                    </Link>
                  </div>
                );
              }
              // A connected wallet whose funds are still loading: hold the skeleton, so the
              // rows don't reorder (and Borrow buttons flip to badges) a second later.
              if (wallet && funds?.state === "loading") {
                return (
                  <Skeleton lines={6} height={36} label="Loading offers" />
                );
              }
              const book = buildBook(
                list,
                {
                  now: now(),
                  paused: config.settings.paused,
                  priceFresh: p?.fresh === true,
                  wallet:
                    wallet && fundsReady
                      ? {
                          address: wallet.address,
                          spendableLovelace: fundsReady.spendableLovelace,
                          hasCollateral: fundsReady.hasCollateral,
                        }
                      : null,
                  wrongNetwork: issue === "wrong-network",
                  pending,
                },
                {
                  filter: {
                    ask: null,
                    termDays: termDays === "any" ? null : termDays,
                    ratioBps: null,
                    end: "any",
                  },
                  sort: "best",
                  onlyFillable: false,
                },
              );
              return (
                <>
                  {p !== null && !p.fresh && (
                    <p className="borrow-notice" role="status">
                      <span className="borrow-notice-dot" aria-hidden="true" />
                      Updating the ADA price · new loans open shortly
                    </p>
                  )}
                  {book.closestShortLovelace !== null && (
                    <p className="small faucet-short">
                      Not enough ADA for these offers.
                      <FaucetNudge asset="ada" />
                    </p>
                  )}
                  {book.rows.length === 0 ? (
                    <div className="borrow-empty">
                      <p className="borrow-empty-title">
                        No offers for this term
                      </p>
                      <p className="borrow-empty-sub">
                        Try another term, or see every offer.
                      </p>
                      <button
                        type="button"
                        className="borrow-empty-link"
                        onClick={() => {
                          setTermDays("any");
                        }}
                      >
                        Show all offers
                      </button>
                    </div>
                  ) : (
                    <OfferTable
                      rows={book.rows}
                      config={config}
                      selected={reviewing}
                      onTake={(o) => {
                        start({ kind: "take", offer: o });
                      }}
                    />
                  )}
                  {book.closestShortLovelace !== null && (
                    <p className="small muted borrow-foot">
                      Closest needs{" "}
                      {adaCeil(book.closestShortLovelace).toLocaleString(
                        "en-US",
                      )}{" "}
                      more ADA.
                    </p>
                  )}
                </>
              );
            }}
          </Load>
        </Card>
        <WalletCard config={config} price={price} />
      </div>
    </>
  );
}

/** The left column's wallet card: ADA, tUSDC, Max borrow, and the ADA price row. */
function WalletCard({
  config,
  price,
}: {
  config: AppConfig;
  price: PriceView | null;
}) {
  const { wallet, funds, open } = useWallet();
  const { decimals, ticker } = config.principal;
  const f = funds?.state === "ready" ? funds.data : null;
  const fraction = price ? { num: price.num, den: price.den } : null;
  const ratio = Math.min(...config.presets.ratioBps);
  return (
    <Card as="aside" className="borrow-wallet" aria-label="Your wallet">
      <h2 className="borrow-label">Your wallet</h2>
      {!wallet ? (
        <div className="borrow-connect">
          <p className="muted">Connect to see what you can borrow.</p>
          <Button importance="primary" wide onClick={open}>
            Connect wallet
          </Button>
        </div>
      ) : !f ? (
        <p className="muted">Checking your wallet…</p>
      ) : (
        <>
          <p className="borrow-ada">
            <span className="yl-fig yl-fig--sm" data-testid="wallet-ada">
              {formatWhole(f.spendableLovelace, 6)}
            </span>{" "}
            <span className="yl-unit">ADA</span>
          </p>
          {fraction && (
            <p className="muted num borrow-worth">
              ≈{" "}
              {formatWhole(
                (f.spendableLovelace * fraction.num) /
                  (fraction.den * 1_000_000n),
                decimals,
              )}{" "}
              {ticker}
            </p>
          )}
          <LabelValues
            className="borrow-kvs"
            rows={[
              { label: ticker, value: formatWhole(f.principal, decimals) },
              ...(fraction
                ? [
                    {
                      label: "Max borrow",
                      value: `${formatWhole(
                        maxBorrow(
                          f.spendableLovelace,
                          ratio,
                          APP_MIN_COLLATERAL_LOVELACE,
                          fraction,
                        ),
                        decimals,
                      )} ${ticker}`,
                      tip: `At ${ratioText(ratio)} collateral and the protocol price, keeping 2 ADA for network costs.`,
                      testId: "max-borrow",
                    },
                  ]
                : []),
            ]}
          />
          {(f.spendableLovelace === 0n || !f.hasCollateral) && (
            <div className="borrow-fund">
              {f.spendableLovelace === 0n ? (
                <p>Your wallet has no ADA yet.</p>
              ) : (
                <p>
                  Your wallet needs a 5 ADA collateral coin.
                  <InfoTooltip label="collateral coin">
                    A pure-ADA coin of 5 ADA or more. Eternl / Lace: Settings →
                    Collateral.
                  </InfoTooltip>
                </p>
              )}
              <FaucetNudge asset="ada" />
            </div>
          )}
        </>
      )}
      <PriceRow price={price} ticker={ticker} />
    </Card>
  );
}

/** The ADA price: the protocol's, with a 30-day sparkline; opens the history sheet. */
function PriceRow({
  price,
  ticker,
}: {
  price: PriceView | null;
  ticker: string;
}) {
  const { now } = useDeps();
  const [open, setOpen] = useState(false);
  const history = useAdaHistory();
  const closes =
    history.state === "ready"
      ? history.data.points.slice(-30).map((p) => p[1])
      : null;
  const value = price ? `${price.adaPrice.toFixed(2)} ${ticker}` : null;
  const ago = price ? formatLeft(now(), price.asOf) : null;
  return (
    <div className="borrow-price">
      <button
        type="button"
        className="borrow-pricebtn"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        <span className="borrow-price-text">
          <span className="borrow-price-label">
            ADA price
            {ago && (
              <>
                {" "}
                · <span className="num">{ago} ago</span>
              </>
            )}
          </span>{" "}
          <span className="num borrow-price-value">
            {value ?? "Not published yet"}
          </span>
          <span className="sr-only">. Open price history</span>
        </span>
        {closes && <Sparkline closes={closes} />}
        <svg
          className="borrow-chevron"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path
            d="M6 3.5L10.5 8 6 12.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && (
        <AdaPriceSheet
          onClose={() => {
            setOpen(false);
          }}
          note={
            value
              ? `Loans use the protocol price, ${value}`
              : "Loans use the protocol price"
          }
        />
      )}
    </div>
  );
}

/** Why a row cannot be taken now, in a few words (and a tip for the detail). */
/** "8.8k" / "950": a shortfall short enough for a one-line pill. */
export function compactAda(lovelace: bigint): string {
  const ada = Number(adaCeil(lovelace));
  if (ada < 1000) return ada.toLocaleString("en-US");
  const k = ada / 1000;
  return `${k >= 100 ? Math.ceil(k).toString() : (Math.ceil(k * 10) / 10).toString()}k`;
}

/** Why a row cannot be taken now: a one-line pill (short), its full words (text) and detail (tip). */
export function reasonOf(f: Fillability): {
  short: string;
  text: string;
  tip?: string;
} {
  switch (f.kind) {
    case "fillable":
      return { short: "Take", text: "You can take this" };
    case "no-wallet":
      return { short: "Connect", text: "Connect to check" };
    case "wrong-network":
      return { short: "Wrong network", text: "Wrong network" };
    case "paused":
      return { short: "Paused", text: "Loans paused" };
    case "price-stale":
      return {
        short: "Price updating",
        text: "Price updating",
        tip: "The price is being updated. Try again in a minute.",
      };
    case "expiring":
      return { short: "Expiring", text: "Expiring, too late to take" };
    case "own":
      return { short: "Yours", text: "Your offer" };
    case "pending":
      return { short: "Being taken…", text: "Being taken…" };
    case "need-ada": {
      const ada = (l: bigint) => formatWhole(l, 6);
      return {
        short: `Short ${compactAda(f.shortLovelace)} ADA`,
        text: `Need ${adaCeil(f.shortLovelace).toLocaleString("en-US")} more ADA`,
        tip: `Needs ${ada(f.needLovelace)} incl. ~2 ADA network costs. You have ${ada(f.haveLovelace)}.`,
      };
    }
    case "no-collateral":
      return {
        short: "Needs collateral",
        text: "Needs a 5 ADA collateral coin",
        tip: "Eternl / Lace: Settings → Collateral.",
      };
  }
}

/** The end-of-term badge (spec 7: "Renewable / Keep lending"); Pay back is the plain case. */
function EndBadge({
  end,
  dayMs,
}: {
  end: OfferRow["terms"]["end"];
  dayMs: number;
}) {
  if (end.kind === "payBack") return null;
  return (
    <span
      className={`borrow-badge borrow-badge--${end.kind === "keepLending" ? "keep" : "renew"}`}
      title={
        end.kind === "keepLending"
          ? `The lender reposts after each repayment until ${formatWhen(end.until, dayMs)}`
          : undefined
      }
    >
      {END_TEXT[end.kind]}
    </span>
  );
}

function OfferTable({
  rows,
  config,
  selected,
  onTake,
}: {
  rows: BookRow[];
  config: AppConfig;
  selected: string | null;
  onTake: (o: OfferRow) => void;
}) {
  const { decimals, ticker } = config.principal;
  return (
    <div className="borrow-scroll">
      <table className="borrow-table">
        <thead>
          <tr>
            <th scope="col">Amount</th>
            <th scope="col">Term</th>
            <th scope="col">Collateral</th>
            <th scope="col">You lock</th>
            <th scope="col" className="borrow-th-risk">
              Risk
            </th>
            <th scope="col">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const o = r.offer;
            const takeable =
              r.fill.kind === "fillable" || r.fill.kind === "no-wallet";
            const own = r.fill.kind === "own";
            const why = reasonOf(r.fill);
            const amount = formatWhole(o.terms.principalAmount, decimals);
            const term = termWords(o.terms.termMs, config.dayMs);
            const cls = [
              "borrow-row",
              selected === o.id && "is-sel",
              !takeable && !own && "is-muted",
              r.fill.kind === "pending" && "shimmer",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <tr key={o.id} data-position-id={o.id} className={cls}>
                <td className="borrow-amount">
                  <span className="borrow-big">{amount}</span>{" "}
                  <span className="muted">{ticker}</span>
                  {!takeable && (
                    // Why it can't be taken, next to the number it's about; the detail on hover.
                    <span
                      className={`borrow-badge borrow-badge--status${own ? "" : " is-warn"}`}
                      title={why.tip ? `${why.text}. ${why.tip}` : why.text}
                      aria-live="polite"
                    >
                      {why.short}
                    </span>
                  )}
                </td>
                <td className="borrow-term">
                  {term} <EndBadge end={o.terms.end} dayMs={config.dayMs} />
                </td>
                <td className="borrow-ratio">
                  <span className="borrow-cell-label">Collateral </span>
                  {ratioText(o.terms.ratioBps)}
                </td>
                <td className="borrow-lock">
                  <span className="borrow-cell-label">You lock </span>
                  {o.quote ? (
                    <>
                      {formatWhole(o.quote.collateralLovelace, 6)}{" "}
                      <span className="muted">ADA</span>
                    </>
                  ) : (
                    <span className="muted">at signing</span>
                  )}
                </td>
                <td className="borrow-risk">
                  <RiskMeter risk={o.risk} />
                  {o.risk && (
                    <span className="sr-only"> {riskLine(o.risk)}</span>
                  )}
                </td>
                <td className="borrow-act">
                  {takeable ? (
                    <Button
                      size="sm"
                      aria-label={`Review: borrow ${amount} ${ticker} for ${term}`}
                      onClick={() => {
                        onTake(o);
                      }}
                    >
                      Borrow
                    </Button>
                  ) : (
                    // Not takeable now: the position page says why and what else is possible.
                    <Link
                      className="yl-btn yl-btn--quiet yl-btn--sm"
                      to={`/positions/${o.id}`}
                      title={why.tip ? `${why.text}. ${why.tip}` : why.text}
                      aria-label={`${why.text}${why.tip ? `. ${why.tip}` : ""}. Open the ${amount} ${ticker} offer for ${term}`}
                    >
                      View
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
