import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useDeps } from "../app/deps";
import { usePref } from "../app/prefs";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { FaucetButton } from "../components/WalletButton";
import {
  Facts,
  InfoTip,
  Load,
  Pill,
  RiskBadge,
  Segmented,
  Skeleton,
  Switch,
  type PillTone,
} from "../components/ui";
import type { AppConfig, OfferRow, PriceView } from "../lib/api/schemas";
import {
  formatIn,
  formatLeft,
  formatWhen,
  formatWhole,
  parseUnits,
} from "../lib/format";
import { ratioText, riskLine } from "../lib/loan";
import {
  adaCeil,
  buildBook,
  SORT_LABELS,
  type BookRow,
  type EndFilter,
  type Fillability,
  type SortKey,
} from "../lib/offerBook";
import { windowAtTake } from "../lib/tx/summary";
import { compressedDays, END_TEXT, termChip, termWords } from "../lib/terms";

const HOUR = 3_600_000;

export default function Borrow() {
  const config = useConfig();
  return (
    <>
      <PromiseBlock />
      <Load value={config} skeleton={<Skeleton lines={8} height={28} />}>
        {(c) => <BorrowBody config={c} />}
      </Load>
    </>
  );
}

/** Spec 1, for borrowers; after the first visit only the headline stays. */
function PromiseBlock() {
  const [seen] = useState(() => localStorage.getItem("yieldloan.seen") === "1");
  useEffect(() => {
    localStorage.setItem("yieldloan.seen", "1");
  }, []);
  return (
    <section className={`promise${seen ? " promise--short" : ""}`}>
      <div>
        <h1 className="display hero">
          Cash for your ADA.
          <br />
          Keep it staked.
        </h1>
        <p className="lede">
          No interest. No liquidation. Your ADA stays staked.
        </p>
      </div>
      {!seen && (
        <ol className="strip" aria-label="How a loan works">
          <li>
            <span className="num-badge">1</span>Lock ADA, still staked
          </li>
          <li>
            <span className="num-badge">2</span>Get tUSDC
          </li>
          <li>
            <span className="num-badge">3</span>Repay the same, get ADA back
          </li>
        </ol>
      )}
    </section>
  );
}

function StatLine({
  config,
  price,
}: {
  config: AppConfig;
  price: PriceView | null;
}) {
  const stats = useApi((a) => a.stats(), "stats", { pollMs: 20_000 });
  const { now } = useDeps();
  const s = stats.state === "ready" ? stats.data : null;
  const { decimals, ticker } = config.principal;
  return (
    <Facts
      className="stat-line"
      label="Market"
      rows={[
        ...(s
          ? [
              {
                label: "On offer",
                value: `${formatWhole(s.offeredPrincipal, decimals)} ${ticker}`,
              },
              { label: "Active loans", value: String(s.activeLoans) },
              { label: "Defaults", value: String(s.defaultedLoans) },
            ]
          : []),
        price
          ? {
              label: "ADA price",
              value: `${price.adaPrice.toFixed(2)} ${ticker}`,
              tip: `Published on-chain by the protocol ${formatLeft(now(), price.asOf)} ago; read only when an offer is taken.`,
            }
          : { label: "ADA price", value: "Not published yet" },
      ]}
    />
  );
}

const END_FILTERS: { value: EndFilter; label: string }[] = [
  { value: "any", label: "Any ending" },
  { value: "payBack", label: END_TEXT.payBack },
  { value: "keepLending", label: END_TEXT.keepLending },
  { value: "renewable", label: END_TEXT.renewable },
];

function BorrowBody({ config }: { config: AppConfig }) {
  const { now } = useDeps();
  const { wallet, funds, machine, open } = useWallet();
  const { start, pending } = useTx();
  const [askText, setAskText] = useState("500");
  const [termDays, setTermDays] = useState<number | "any">("any");
  const [ratio, setRatio] = useState<number | "any">("any");
  const [end, setEnd] = useState<EndFilter>("any");
  const [sort, setSort] = useState<SortKey>("best");
  const [only, setOnly] = usePref("yieldloan.onlyFillable", false);
  const offers = useApi((a) => a.offers(), "offers", { pollMs: 20_000 });
  const { decimals, ticker } = config.principal;
  const ask = parseUnits(askText, decimals);
  const askError =
    askText.trim() !== "" && ask === null ? "Enter an amount, like 500." : null;
  const fundsReady = funds?.state === "ready" ? funds.data : null;
  const issue = machine.kind === "connected" ? machine.issue : null;
  const price = offers.state === "ready" ? offers.data.price : null;

  return (
    <>
      <StatLine config={config} price={price} />
      <section className="card ask-bar" aria-label="What you want">
        <label htmlFor="ask" className="ask-label">
          I want
        </label>
        <span className="ask-input">
          <input
            id="ask"
            inputMode="decimal"
            className="display num"
            value={askText}
            aria-invalid={askError !== null}
            aria-describedby={askError ? "ask-error" : undefined}
            onChange={(e) => {
              setAskText(e.target.value);
            }}
          />
          <span className="strong">{ticker}</span>
        </span>
        <span className="ask-label">for</span>
        <Segmented<number | "any">
          label="Term"
          options={[
            ...config.presets.termDays.map((d) => ({
              value: d,
              label: termChip(d * config.dayMs, config.dayMs),
            })),
            { value: "any", label: "Any" },
          ]}
          value={termDays}
          onChange={setTermDays}
        />
        <span className="ask-have muted num">
          {fundsReady ? (
            <>
              You have{" "}
              <b className="ink">
                {formatWhole(fundsReady.spendableLovelace, 6)} ADA
              </b>{" "}
              to lock
            </>
          ) : wallet ? (
            "Checking your wallet…"
          ) : null}
        </span>
        {askError && (
          <p id="ask-error" className="field-error" role="alert">
            {askError}
          </p>
        )}
        {compressedDays(config.dayMs) && (
          <p className="small muted ask-foot">
            1 day = 1 minute on the devnet.
          </p>
        )}
      </section>
      {fundsReady &&
        (fundsReady.spendableLovelace === 0n || !fundsReady.hasCollateral) && (
          <div className="card notice">
            {fundsReady.spendableLovelace === 0n ? (
              <p>Your wallet has no ADA yet.</p>
            ) : (
              <p>
                Your wallet needs a 5 ADA collateral coin.
                <InfoTip label="collateral coin">
                  A pure-ADA coin of 5 ADA or more. Eternl / Lace: Settings →
                  Collateral.
                </InfoTip>
              </p>
            )}
            <FaucetButton />
          </div>
        )}
      <Load
        value={offers}
        skeleton={<Skeleton lines={6} height={36} label="Loading offers" />}
      >
        {({ offers: list, price: p }) => {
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
                ask,
                termDays: termDays === "any" ? null : termDays,
                ratioBps: ratio === "any" ? null : ratio,
                end,
              },
              sort,
              onlyFillable: only,
            },
          );
          if (list.length === 0) {
            return (
              <section className="card empty">
                <p>No offers yet.</p>
                <Link to="/lend">Be the first lender →</Link>
              </section>
            );
          }
          const take = (o: OfferRow) => {
            start({ kind: "take", offer: o });
          };
          return (
            <>
              {p !== null && !p.fresh && (
                <p className="card notice" role="status">
                  Price updating. Try again in a minute.
                </p>
              )}
              {book.best ? (
                <BestCard
                  row={book.best}
                  config={config}
                  now={now()}
                  onBorrow={take}
                />
              ) : !wallet && book.rows[0] ? (
                <BestCard
                  row={book.rows[0]}
                  config={config}
                  now={now()}
                  onBorrow={open}
                  connect
                />
              ) : null}
              <section className="card book" aria-label="All offers">
                <div className="book-head">
                  <h2 className="display">All offers</h2>
                  <div className="book-tools">
                    <label className="sort">
                      Collateral{" "}
                      <select
                        value={String(ratio)}
                        onChange={(e) => {
                          setRatio(
                            e.target.value === "any"
                              ? "any"
                              : Number(e.target.value),
                          );
                        }}
                      >
                        <option value="any">Any</option>
                        {config.presets.ratioBps.map((r) => (
                          <option key={r} value={r}>
                            {ratioText(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sort">
                      Ends{" "}
                      <select
                        value={end}
                        onChange={(e) => {
                          setEnd(e.target.value as EndFilter);
                        }}
                      >
                        {END_FILTERS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sort">
                      Sort{" "}
                      <select
                        value={sort}
                        onChange={(e) => {
                          setSort(e.target.value as SortKey);
                        }}
                      >
                        {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                          <option key={k} value={k}>
                            {SORT_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Switch
                      checked={only && wallet !== null}
                      onChange={setOnly}
                      disabled={wallet === null}
                    >
                      Only offers I can take
                    </Switch>
                  </div>
                </div>
                {book.rows.length === 0 ? (
                  <div className="empty">
                    <p>
                      {only && wallet !== null
                        ? "No offers you can take."
                        : "No offers match these filters."}
                      {book.closestShortLovelace !== null &&
                        ` Closest needs ${adaCeil(book.closestShortLovelace).toLocaleString("en-US")} more ADA.`}
                    </p>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setOnly(false);
                        setTermDays("any");
                        setRatio("any");
                        setEnd("any");
                      }}
                    >
                      Show all
                    </button>
                  </div>
                ) : (
                  <BookTable
                    rows={book.rows}
                    config={config}
                    now={now()}
                    onTake={take}
                  />
                )}
                {wallet === null && (
                  <div className="book-foot">
                    <span>Connect to check which offers you can take.</span>
                    <button type="button" className="btn-link" onClick={open}>
                      Connect wallet
                    </button>
                  </div>
                )}
                {book.hidden > 0 && book.rows.length > 0 && (
                  <div className="book-foot">
                    <span>{book.hidden} hidden by the filters</span>
                  </div>
                )}
              </section>
            </>
          );
        }}
      </Load>
    </>
  );
}

/** The end-of-term badge (spec 7: "Renewable / Keep lending"). */
export function EndBadge({
  end,
  dayMs,
}: {
  end: OfferRow["terms"]["end"];
  dayMs: number;
}) {
  if (end.kind === "keepLending")
    return (
      <span
        className="badge"
        title={`The lender reposts after each repayment until ${formatWhen(end.until, dayMs)}`}
      >
        Keep lending
      </span>
    );
  return <span className="badge">{END_TEXT[end.kind]}</span>;
}

function BestCard({
  row,
  config,
  now,
  onBorrow,
  connect = false,
}: {
  row: BookRow;
  config: AppConfig;
  now: number;
  onBorrow: (o: OfferRow) => void;
  connect?: boolean;
}) {
  const o = row.offer;
  const { decimals, ticker } = config.principal;
  const get = `${formatWhole(o.terms.principalAmount, decimals)} ${ticker}`;
  const w = windowAtTake(now, o.terms.termMs, config.settings);
  const lock = o.quote
    ? `${formatWhole(o.quote.collateralLovelace, 6)} ADA`
    : "Set at signing";
  return (
    <section className="best rise" aria-label="Best for you">
      <div className="best-text">
        <span className="eyebrow">BEST FOR YOU</span>
        <span className="display num best-title">
          {get} for {termWords(o.terms.termMs, config.dayMs)}
        </span>
        <Facts
          className="best-rows"
          rows={[
            { label: "You lock", value: lock },
            o.terms.end.kind === "renewable"
              ? {
                  label: "Renews every",
                  value: termWords(o.terms.termMs, config.dayMs),
                  tip: "Until either side gives notice.",
                }
              : {
                  label: "Repay by",
                  value: formatWhen(w.due, config.dayMs),
                  tip: "No interest, no liquidation. Your ADA stays staked; its rewards go to the lender.",
                },
          ]}
        />
      </div>
      <button
        type="button"
        className="btn btn-on-accent btn-lg"
        onClick={() => {
          onBorrow(o);
        }}
      >
        {connect ? "Connect wallet" : `Borrow ${get}`}
      </button>
    </section>
  );
}

/** The reason pill's words and tone. */
export function reasonPill(f: Fillability): {
  text: string;
  tone: PillTone;
  tip?: string;
} {
  switch (f.kind) {
    case "fillable":
      return { text: "You can take this", tone: "ok" };
    case "no-wallet":
      return { text: "Connect to check", tone: "neutral" };
    case "wrong-network":
      return { text: "Wrong network", tone: "warn" };
    case "paused":
      return { text: "Loans paused", tone: "neutral" };
    case "price-stale":
      return {
        text: "Price updating",
        tone: "neutral",
        tip: "The price is being updated. Try again in a minute.",
      };
    case "expiring":
      return { text: "Expiring, too late to take", tone: "neutral" };
    case "own":
      return { text: "Your offer", tone: "neutral" };
    case "pending":
      return { text: "Being taken…", tone: "neutral" };
    case "need-ada": {
      const ada = (l: bigint) => formatWhole(l, 6);
      return {
        text: `Need ${adaCeil(f.shortLovelace).toLocaleString("en-US")} more ADA`,
        tone: "warn",
        tip: `Needs ${ada(f.needLovelace)} incl. ~2 ADA network costs. You have ${ada(f.haveLovelace)}.`,
      };
    }
    case "no-collateral":
      return {
        text: "Needs a 5 ADA collateral UTxO",
        tone: "warn",
        tip: "Eternl / Lace: Settings → Collateral.",
      };
  }
}

function BookTable({
  rows,
  config,
  now,
  onTake,
}: {
  rows: BookRow[];
  config: AppConfig;
  now: number;
  onTake: (o: OfferRow) => void;
}) {
  const { decimals, ticker } = config.principal;
  return (
    <div className="book-scroll">
      <table className="book-table">
        <thead>
          <tr>
            <th scope="col">You get</th>
            <th scope="col">Term</th>
            <th scope="col">You lock</th>
            <th scope="col">Risk</th>
            <th scope="col">Expires</th>
            <th scope="col" className="right">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const o = r.offer;
            const fillable = r.fill.kind === "fillable";
            const unknown = r.fill.kind === "no-wallet";
            const own = r.fill.kind === "own";
            const pill = reasonPill(r.fill);
            const soon = o.expiresAt !== null && o.expiresAt - now < HOUR;
            return (
              <tr
                key={o.id}
                data-position-id={o.id}
                className={`row${fillable || own || unknown ? "" : " row--muted"}${r.fill.kind === "pending" ? " shimmer" : ""}`}
              >
                <td data-label="You get">
                  <span className="display num cell-big">
                    {formatWhole(o.terms.principalAmount, decimals)}
                  </span>{" "}
                  <span className="muted small">{ticker}</span>
                </td>
                <td data-label="Term">
                  <span className="strong">
                    {termChip(o.terms.termMs, config.dayMs)}
                  </span>{" "}
                  <EndBadge end={o.terms.end} dayMs={config.dayMs} />
                </td>
                <td data-label="You lock" className="num">
                  {o.quote ? (
                    <span className="strong">
                      {formatWhole(o.quote.collateralLovelace, 6)} ADA
                    </span>
                  ) : (
                    <span className="muted">at signing</span>
                  )}{" "}
                  <span className="badge">{ratioText(o.terms.ratioBps)}</span>
                </td>
                <td data-label="Risk">
                  <RiskBadge risk={o.risk} />
                  {o.risk && (
                    <span className="sr-only"> {riskLine(o.risk)}</span>
                  )}
                </td>
                <td
                  data-label="Expires"
                  className={`num${soon ? " warn-text strong" : ""}`}
                >
                  {o.expiresAt === null
                    ? "—"
                    : formatIn(o.expiresAt, now).replace("in ", "")}
                </td>
                <td className="right status-cell">
                  <span aria-live="polite">
                    {!fillable && !unknown && (
                      <Pill
                        tone={pill.tone}
                        {...(pill.tip ? { title: pill.tip } : {})}
                      >
                        {pill.text}
                      </Pill>
                    )}
                  </span>
                  {pill.tip && <span className="sr-only">{pill.tip}</span>}
                  {fillable || unknown ? (
                    <button
                      type="button"
                      className={fillable ? "btn btn-primary" : "btn btn-quiet"}
                      aria-label={`${fillable ? "Borrow" : "View"} ${formatWhole(o.terms.principalAmount, decimals)} ${ticker} for ${termWords(o.terms.termMs, config.dayMs)}`}
                      onClick={() => {
                        onTake(o);
                      }}
                    >
                      {fillable ? "Borrow" : "View"}
                    </button>
                  ) : (
                    // Not takeable now: the position page says why and what else is possible.
                    <Link
                      className={own ? "btn btn-secondary" : "btn btn-quiet"}
                      to={`/positions/${o.id}`}
                      aria-label={`Open the ${formatWhole(o.terms.principalAmount, decimals)} ${ticker} offer for ${termWords(o.terms.termMs, config.dayMs)}`}
                    >
                      Open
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
