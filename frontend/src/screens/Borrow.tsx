import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, useStakingApy } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { FaucetButton } from "../components/WalletButton";
import {
  Load,
  Pill,
  Skeleton,
  Switch,
  WithPrice,
  type PillTone,
} from "../components/ui";
import type { OfferView, PricedConfig } from "../lib/api/schemas";
import {
  formatDate,
  formatLeft,
  formatUnits,
  formatWhole,
  parseUnits,
} from "../lib/format";
import { collateralUsd, extraRepayPct, rewardsGivenUp } from "../lib/loan";
import {
  adaCeil,
  buildBook,
  SORT_LABELS,
  type BookRow,
  type Fillability,
  type SortKey,
} from "../lib/offerBook";
import { usePref } from "../app/prefs";
import { repayWindowFor } from "../lib/tx/summary";
import { termLabel, termPresets, termWords } from "../lib/terms";

/** Settings without `maxValidityMs`: the SDK's default accept range. */
const DEFAULT_VALIDITY_MS = 900_000;
const HOUR = 3_600_000;

export default function Borrow() {
  const config = useConfig();
  return (
    <>
      <PromiseBlock />
      <Load value={config} skeleton={<Skeleton lines={8} height={28} />}>
        {(c) => (
          <WithPrice config={c}>{(p) => <BorrowBody config={p} />}</WithPrice>
        )}
      </Load>
    </>
  );
}

/** Section 4.1: the promise; after the first visit only the headline stays. */
function PromiseBlock() {
  const [seen] = useState(() => localStorage.getItem("yieldloan.seen") === "1");
  useEffect(() => {
    localStorage.setItem("yieldloan.seen", "1");
  }, []);
  return (
    <section className={`promise${seen ? " promise--short" : ""}`}>
      <div>
        <h1 className="display hero">
          Borrow dollars.
          <br />
          Keep your ADA staked.
        </h1>
        <p className="lede">No liquidations. Ever.</p>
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

function StatLine({ config }: { config: PricedConfig }) {
  const stats = useApi((a) => a.stats(), "stats", { pollMs: 20_000 });
  if (stats.state !== "ready") return <p className="stat-line muted">&nbsp;</p>;
  const s = stats.data;
  return (
    <p className="stat-line muted num">
      {formatWhole(s.offeredPrincipal, config.principal.decimals)}{" "}
      {config.principal.ticker} on offer · {s.uniqueLenders} lender
      {s.uniqueLenders === 1 ? "" : "s"} · {s.defaultedLoans} default
      {s.defaultedLoans === 1 ? "" : "s"} · ADA ${config.adaUsd.toFixed(2)}
    </p>
  );
}

type TermChoice = number | "any";

function BorrowBody({ config }: { config: PricedConfig }) {
  const { env, now } = useDeps();
  const { wallet, funds, machine, open } = useWallet();
  const { start, pending } = useTx();
  const [demo, setDemo] = useState(false);
  const presets = termPresets(env.network, config.params, demo);
  const [askText, setAskText] = useState("500");
  const [term, setTerm] = useState<TermChoice>(
    presets.find((p) => p.id === "3m")?.ms ?? "any",
  );
  const [sort, setSort] = useState<SortKey>("best");
  const [only, setOnly] = usePref("yieldloan.onlyFillable", false);
  const offers = useApi((a) => a.offers(), "offers", { pollMs: 20_000 });
  const { decimals, ticker } = config.principal;
  const ask = parseUnits(askText, decimals);
  const askError =
    askText.trim() !== "" && ask === null ? "Enter an amount, like 500." : null;
  const fundsReady = funds?.state === "ready" ? funds.data : null;
  const issue = machine.kind === "connected" ? machine.issue : null;

  return (
    <>
      <StatLine config={config} />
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
        <div role="radiogroup" aria-label="Term" className="segmented">
          {[
            ...presets.map((p) => ({ v: p.ms, l: p.label })),
            { v: "any" as TermChoice, l: "Any" },
          ].map((o) => (
            <button
              key={String(o.v)}
              type="button"
              role="radio"
              aria-checked={term === o.v}
              onClick={() => {
                setTerm(o.v);
              }}
            >
              {o.l}
            </button>
          ))}
        </div>
        {env.network === "devnet" && (
          <Switch checked={demo} onChange={setDemo}>
            Demo terms
          </Switch>
        )}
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
      </section>
      {fundsReady &&
        (fundsReady.spendableLovelace === 0n || !fundsReady.hasCollateral) && (
          <div className="card notice">
            <p>
              {fundsReady.spendableLovelace === 0n
                ? "Your wallet has no ADA yet."
                : "Your wallet needs a pure-ADA coin of 5 ADA or more as collateral (Eternl / Lace: Settings → Collateral)."}
            </p>
            <FaucetButton />
          </div>
        )}
      <Load
        value={offers}
        skeleton={<Skeleton lines={6} height={36} label="Loading offers" />}
      >
        {({ offers: list }) => {
          const book = buildBook(
            list,
            {
              now: now(),
              maxValidityMs: config.params.maxValidityMs ?? DEFAULT_VALIDITY_MS,
              paused: config.paused === true,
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
              ask: { principal: ask, termMs: term === "any" ? null : term },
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
          const cta = (o: OfferView) => {
            start({ kind: "acceptOffer", offer: o });
          };
          return (
            <>
              {book.best ? (
                <BestCard
                  row={book.best}
                  config={config}
                  now={now()}
                  onBorrow={cta}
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
                      Only offers I can fill
                    </Switch>
                  </div>
                </div>
                {book.rows.length === 0 ? (
                  <div className="empty">
                    <p>
                      No offers you can fill.
                      {book.closestShortLovelace !== null &&
                        ` Closest needs ${adaCeil(book.closestShortLovelace).toLocaleString("en-US")} more ADA.`}
                    </p>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setOnly(false);
                      }}
                    >
                      Show all
                    </button>
                  </div>
                ) : (
                  <BookTable
                    rows={book.rows}
                    sort={sort}
                    config={config}
                    now={now()}
                    onOpen={cta}
                    onCancel={(o) => {
                      start({ kind: "cancelOffer", offer: o });
                    }}
                    ownAddress={wallet?.address ?? null}
                  />
                )}
                {wallet === null && (
                  <div className="book-foot">
                    <span>Connect to check which offers you can fill.</span>
                    <button type="button" className="btn-link" onClick={open}>
                      Connect wallet
                    </button>
                  </div>
                )}
                {only &&
                  wallet !== null &&
                  book.hidden > 0 &&
                  book.rows.length > 0 && (
                    <div className="book-foot">
                      <span>{book.hidden} hidden: you can't fill them yet</span>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => {
                          setOnly(false);
                        }}
                      >
                        Show
                      </button>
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

function BestCard({
  row,
  config,
  now,
  onBorrow,
  connect = false,
}: {
  row: BookRow;
  config: PricedConfig;
  now: number;
  onBorrow: (o: OfferView) => void;
  connect?: boolean;
}) {
  const o = row.offer;
  const { decimals } = config.principal;
  const w = repayWindowFor(now, o.durationMs, config.params);
  const staking = useStakingApy();
  const givenUp = rewardsGivenUp(
    o.collateralLovelace,
    staking.apy,
    o.durationMs,
  );
  const get = formatWhole(o.principalAmount, decimals);
  return (
    <section className="best rise" aria-label="Best for you">
      <div className="best-text">
        <span className="eyebrow">BEST FOR YOU</span>
        <span className="display num best-title">
          {get} {config.principal.ticker} for {termWords(o.durationMs)}
        </span>
        <span className="num best-sub">
          Lock {formatWhole(o.collateralLovelace, 6)} ADA · repay{" "}
          {formatUnits(o.repayAmount, decimals)} {config.principal.ticker} by{" "}
          {formatDate(w.to)} · no liquidation
        </span>
        <span className="num best-sub">
          Over {termWords(o.durationMs)} your ADA's staking rewards (~
          {staking.apy.toFixed(2)}%/yr ≈ {formatWhole(givenUp, 6)} ADA) go to
          the lender.
        </span>
      </div>
      <button
        type="button"
        className="btn btn-on-accent btn-lg"
        onClick={() => {
          onBorrow(o);
        }}
      >
        {connect
          ? "Connect wallet"
          : `Borrow ${get} ${config.principal.ticker}`}
      </button>
    </section>
  );
}

/** The reason pill's words and tone (UX_SPEC.md section 5, Reason pill). */
export function reasonPill(f: Fillability): {
  text: string;
  tone: PillTone;
  tip?: string;
} {
  switch (f.kind) {
    case "fillable":
      return { text: "You can fill this", tone: "ok" };
    case "no-wallet":
      return { text: "Connect to check", tone: "neutral" };
    case "wrong-network":
      return { text: "Wrong network", tone: "warn" };
    case "paused":
      return { text: "Loans paused", tone: "neutral" };
    case "expired":
      return { text: "Expired", tone: "neutral" };
    case "expiring":
      return { text: "Expiring, too late to fill", tone: "neutral" };
    case "own":
      return { text: "Your offer", tone: "neutral" };
    case "pending":
      return { text: "Being filled…", tone: "neutral" };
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
  sort,
  config,
  now,
  onOpen,
  onCancel,
  ownAddress,
}: {
  rows: BookRow[];
  sort: SortKey;
  config: PricedConfig;
  now: number;
  onOpen: (o: OfferView) => void;
  onCancel: (o: OfferView) => void;
  ownAddress: string | null;
}) {
  const { decimals, ticker } = config.principal;
  const ariaSort = (col: "get" | "term") =>
    sort === "biggest" && col === "get"
      ? "descending"
      : col === "term" && (sort === "shortest" || sort === "longest")
        ? sort === "shortest"
          ? "ascending"
          : "descending"
        : undefined;
  return (
    <div className="book-scroll">
      <table className="book-table">
        <thead>
          <tr>
            <th scope="col" aria-sort={ariaSort("get")}>
              You get
            </th>
            <th scope="col" aria-sort={ariaSort("term")}>
              Term
            </th>
            <th scope="col">You lock</th>
            <th scope="col">Loan size</th>
            <th scope="col">You repay</th>
            <th scope="col">Expires</th>
            <th scope="col" className="right">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const o = r.offer;
            const own = o.lender.address === ownAddress;
            const fillable = r.fill.kind === "fillable";
            // No pill when it would say nothing new: a fillable row has its
            // Borrow button, and without a wallet every row would read the
            // same "Connect to check" (one line under the table says it).
            const unknown = r.fill.kind === "no-wallet";
            const pill = reasonPill(r.fill);
            const extra = extraRepayPct(o);
            const soon = o.expiresAt !== null && o.expiresAt - now < HOUR;
            const size = o.loanSizePct;
            return (
              <tr
                key={o.name}
                className={`row${fillable || own || unknown ? "" : " row--muted"}${r.fill.kind === "pending" ? " shimmer" : ""}`}
              >
                <td data-label="You get">
                  <span className="display num cell-big">
                    {formatWhole(o.principalAmount, decimals)}
                  </span>{" "}
                  <span className="muted small">{ticker}</span>
                </td>
                <td data-label="Term">
                  <span
                    className="strong"
                    title={`Repay ${formatDate(repayWindowFor(now, o.durationMs, config.params).from)} – ${formatDate(repayWindowFor(now, o.durationMs, config.params).to)}`}
                  >
                    {termLabel(o.durationMs)}
                  </span>
                  {r.differentTerm && (
                    <span className="tag">Different term</span>
                  )}
                </td>
                <td data-label="You lock" className="num">
                  <span className="strong">
                    {formatWhole(o.collateralLovelace, 6)} ADA
                  </span>{" "}
                  <span className="muted small usd">
                    ≈ $
                    {Math.round(
                      collateralUsd(o.collateralLovelace, config.adaUsd),
                    ).toLocaleString("en-US")}
                  </span>
                </td>
                <td data-label="Loan size">
                  {size === null ? (
                    "—"
                  ) : (
                    <span className="size">
                      <span className="num strong">{Math.round(size)}%</span>
                      <span className="size-bar" aria-hidden="true">
                        <span
                          style={{ width: `${String(Math.min(100, size))}%` }}
                        />
                      </span>
                    </span>
                  )}
                </td>
                <td data-label="You repay" className="num">
                  {extra > 0
                    ? `+${extra.toFixed(1)}% = ${formatUnits(o.repayAmount, decimals)}`
                    : formatWhole(o.repayAmount, decimals)}
                </td>
                <td
                  data-label="Expires"
                  className={`num${soon ? " warn-text strong" : ""}`}
                >
                  {o.expiresAt === null
                    ? "—"
                    : o.expiresAt <= now
                      ? "Expired"
                      : formatLeft(o.expiresAt, now)}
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
                  {own ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={r.fill.kind === "pending"}
                      onClick={() => {
                        onCancel(o);
                      }}
                    >
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={fillable ? "btn btn-primary" : "btn btn-quiet"}
                      aria-label={`${fillable ? "Borrow" : "View"} ${formatWhole(o.principalAmount, decimals)} ${ticker} for ${termWords(o.durationMs)}`}
                      onClick={() => {
                        onOpen(o);
                      }}
                    >
                      {fillable ? "Borrow" : "View"}
                    </button>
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
