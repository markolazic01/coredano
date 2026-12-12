import { useState } from "react";
import { Link } from "react-router";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, usePools, usePrice } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { Load, RiskBadge, Segmented, Skeleton } from "../components/ui";
import type { AppConfig, PriceView } from "../lib/api/schemas";
import {
  formatAda,
  formatUnits,
  formatWhen,
  formatWhole,
  parseUnits,
  poolLabel,
} from "../lib/format";
import {
  lendCheck,
  lendMessage,
  quotedPrincipal,
  type EndChoice,
} from "../lib/lendForm";
import {
  collateralFor,
  estYieldPct,
  formatPct,
  ratioText,
  riskFor,
  riskLine,
} from "../lib/loan";
import { statusOf } from "../lib/position";
import {
  compressedDays,
  daysWords,
  endOfDay,
  isoDay,
  termWords,
} from "../lib/terms";

/** How long a new offer stays open, in network days (Keep lending: until its date). */
export const OFFER_OPEN_DAYS = 30;
/** The lender's floor (spec 3, `min_collateral_lovelace`): never lock less, whatever the price. */
export const MIN_COLLATERAL_LOVELACE = 5_000_000n;

export default function Lend() {
  const config = useConfig();
  return (
    <>
      <div>
        <h1 className="display h-page">Lend tUSDC. Earn ADA staking yield.</h1>
        <p className="lede">
          Set it once. Borrowers lock ADA worth more than the loan; its staking
          rewards are your yield.
        </p>
      </div>
      <Load value={config} skeleton={<Skeleton lines={8} height={28} />}>
        {(c) => <LendBody config={c} />}
      </Load>
    </>
  );
}

const END_OPTIONS: { value: EndChoice; label: string; hint: string }[] = [
  {
    value: "payBack",
    label: "Pay me back",
    hint: "At the end of the term the borrower repays and the loan ends.",
  },
  {
    value: "keepLending",
    label: "Keep lending until…",
    hint: "When it is repaid, it goes back on offer for the next borrower, until the date you pick.",
  },
  {
    value: "renewable",
    label: "Renew with the same borrower",
    hint: "It renews every term with no transaction, until either side gives notice.",
  },
];

function LendBody({ config }: { config: AppConfig }) {
  const { now } = useDeps();
  const { wallet, funds, open } = useWallet();
  const { start } = useTx();
  const price = usePrice();
  const pools = usePools();
  const { presets, dayMs, settings } = config;
  const { decimals, ticker } = config.principal;
  const [amount, setAmount] = useState("500");
  const [days, setDays] = useState(
    presets.termDays[1] ?? presets.termDays[0] ?? 30,
  );
  const [ratio, setRatio] = useState(
    presets.ratioBps[1] ?? presets.ratioBps[0] ?? 30_000,
  );
  const [end, setEnd] = useState<EndChoice>("payBack");
  const [until, setUntil] = useState<number | null>(null);
  const [rewardsTo, setRewardsTo] = useState("");
  const [proceedsTo, setProceedsTo] = useState("");
  const [pickedPool, setPool] = useState<string | null>(null);
  const poolList = pools.state === "ready" ? pools.data.pools : [];
  const pool = pickedPool ?? poolList[0]?.id ?? null;
  const termMs = days * dayMs;
  const t = now();
  const balance = funds?.state === "ready" ? funds.data.principal : null;

  const check = lendCheck({
    paused: settings.paused,
    amountText: amount,
    decimals,
    minPrincipal: settings.minPrincipal,
    termMs,
    now: t,
    end,
    until,
    rewardsTo,
    proceedsTo,
    pool,
    loanAddress: config.deployment.loan.address,
    wallet: wallet ? { principalBalance: balance } : null,
  });
  // Quote what was typed even while another field blocks posting.
  const principal =
    quotedPrincipal(check) ?? parseUnits(amount, decimals) ?? 0n;
  const message = lendMessage(check, ticker, decimals, dayMs);
  const risk = riskFor(config.risk, ratio, days);
  const yieldPct = estYieldPct(config.stakingRateEstimatePct, ratio);
  const amt = `${formatWhole(principal, decimals)} ${ticker}`;

  const post = () => {
    if (check.kind === "no-wallet") {
      open();
      return;
    }
    if (check.kind !== "ready" || pool === null) return;
    start({
      kind: "create",
      terms: {
        principalAmount: check.principal,
        ratioBps: ratio,
        minCollateralLovelace: MIN_COLLATERAL_LOVELACE,
        termMs,
        end: check.end,
        rewardsTo: rewardsTo.trim() || null,
        proceedsTo: proceedsTo.trim() || null,
      },
      expiresAt:
        check.end.kind === "keepLending"
          ? check.end.until
          : t + OFFER_OPEN_DAYS * dayMs,
      pool,
      poolLabel: poolLabel(poolList, pool),
    });
  };

  return (
    <>
      <div className="lend-grid">
        <form
          className="card form-card"
          aria-label="New offer"
          onSubmit={(e) => {
            e.preventDefault();
            post();
          }}
        >
          <div className="field">
            <div className="field-head">
              <label htmlFor="amt" className="strong">
                1 · Amount
              </label>
              {balance !== null && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => {
                    setAmount(
                      formatUnits(balance, decimals, decimals).replace(
                        /,/g,
                        "",
                      ),
                    );
                  }}
                >
                  Max {formatWhole(balance, decimals)}
                </button>
              )}
            </div>
            <span className="ask-input ask-input--wide">
              <input
                id="amt"
                inputMode="decimal"
                className="display num"
                value={amount}
                aria-invalid={
                  check.kind === "invalid" ||
                  check.kind === "below-min" ||
                  check.kind === "exceeds-balance"
                }
                aria-describedby="lend-msg"
                onChange={(e) => {
                  setAmount(e.target.value);
                }}
              />
              <span className="strong">{ticker}</span>
            </span>
          </div>
          <div className="field">
            <span className="strong" id="term-label">
              2 · Term
            </span>
            <Segmented
              label="Term"
              options={presets.termDays.map((d) => ({
                value: d,
                label: daysWords(d),
              }))}
              value={days}
              onChange={setDays}
            />
            {compressedDays(dayMs) && (
              <span className="small muted">
                1 day = 1 minute on the devnet.
              </span>
            )}
          </div>
          <div className="field">
            <span className="strong">3 · Collateral</span>
            <Segmented
              label="Collateral"
              options={presets.ratioBps.map((r) => ({
                value: r,
                label: ratioText(r),
              }))}
              value={ratio}
              onChange={setRatio}
            />
            <span className="small muted">
              The borrower locks ADA worth this much of the loan. Higher is
              safer for you; lower fills faster.
            </span>
          </div>
          <fieldset className="field end-choice">
            <legend className="strong">4 · At the end of the term</legend>
            {END_OPTIONS.map((o) => (
              <label
                key={o.value}
                className={`choice${end === o.value ? " choice--on" : ""}`}
              >
                <input
                  type="radio"
                  name="end"
                  value={o.value}
                  checked={end === o.value}
                  onChange={() => {
                    setEnd(o.value);
                  }}
                />
                <span className="choice-body">
                  {o.label}
                  <span className="small muted block">{o.hint}</span>
                </span>
              </label>
            ))}
            {end === "keepLending" && (
              <UntilInput
                dayMs={dayMs}
                now={t}
                termMs={termMs}
                until={until}
                onChange={setUntil}
              />
            )}
          </fieldset>
          <details className="field advanced">
            <summary className="strong">Advanced</summary>
            <label className="stack-tight">
              <span className="strong small">Stake pool</span>
              {pools.state === "error" ? (
                <span className="field-error">Couldn't load the pools.</span>
              ) : (
                <select
                  value={pool ?? ""}
                  onChange={(e) => {
                    setPool(e.target.value);
                  }}
                >
                  {poolList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {poolLabel(poolList, p.id)}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <AddressField
              id="rewards-to"
              label="Send rewards to"
              value={rewardsTo}
              onChange={setRewardsTo}
              error={
                check.kind === "bad-address" && check.field === "rewardsTo"
              }
            />
            <AddressField
              id="proceeds-to"
              label="Send repayments to"
              value={proceedsTo}
              onChange={setProceedsTo}
              error={
                check.kind === "bad-address" && check.field === "proceedsTo"
              }
            />
            <p className="small muted">
              Leave empty to pay whoever holds the lender token (recommended):
              selling the token then moves the payouts too. A custom address
              keeps getting paid until the lender side changes it.
            </p>
          </details>
        </form>
        <section className="card readout" aria-label="Your offer">
          <span className="eyebrow muted">YOU EARN</span>
          <div className="apr-row">
            <span className="display num apr">≈ {formatPct(yieldPct)}</span>
            <span className="display apr-unit">/yr</span>
            <span className="pill pill--reward">in ADA, while lent</span>
          </div>
          <p className="risk-line" data-testid="risk-line">
            <RiskBadge risk={risk} />{" "}
            {risk
              ? `${riskLine(risk)} · about ${formatPct(yieldPct)} a year in ADA while lent`
              : `about ${formatPct(yieldPct)} a year in ADA while lent`}
          </p>
          <Quote
            price={price.state === "ready" ? price.data : null}
            principal={principal}
            ratio={ratio}
            config={config}
          />
          <div className="readout-lines num">
            {risk && (
              <div>
                Back-test since 2018: {formatPct(risk.defaultPct)} of these
                loans defaulted; the worst fall in a term was{" "}
                {formatPct(risk.worstFallPct)}.
              </div>
            )}
            <div>
              {end === "payBack"
                ? `Repaid ${termWords(termMs, dayMs)} after a borrower takes it.`
                : end === "keepLending"
                  ? until === null
                    ? "Reposted after each repayment until your date."
                    : `Reposted after each repayment until ${formatWhen(until, dayMs)}.`
                  : `Renews every ${termWords(termMs, dayMs)} until either side gives notice.`}
            </div>
            <div>
              Rewards: 90% to you, 10% to the protocol. No interest is paid in
              cash.
            </div>
          </div>
          {message && (
            <p
              id="lend-msg"
              className={check.kind === "checking" ? "muted" : "field-error"}
              role="status"
            >
              {message}
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={check.kind !== "ready" && check.kind !== "no-wallet"}
            onClick={post}
          >
            {check.kind === "no-wallet"
              ? "Connect wallet"
              : `Post offer · ${amt}`}
          </button>
        </section>
      </div>
      {wallet && <YourOffers address={wallet.address} config={config} />}
    </>
  );
}

function AddressField({
  id,
  label,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error: boolean;
}) {
  return (
    <label className="stack-tight" htmlFor={id}>
      <span className="strong small">{label}</span>
      <input
        id={id}
        className="text-input mono"
        placeholder="Whoever holds the lender token"
        value={value}
        aria-invalid={error}
        aria-describedby={error ? "lend-msg" : undefined}
        spellCheck={false}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </label>
  );
}

/** "Keep lending until [date]"; on the devnet (1 day = 1 minute) a count of days instead. */
function UntilInput({
  dayMs,
  now,
  termMs,
  until,
  onChange,
}: {
  dayMs: number;
  now: number;
  termMs: number;
  until: number | null;
  onChange: (t: number | null) => void;
}) {
  if (compressedDays(dayMs)) {
    const days =
      until === null ? "" : String(Math.round((until - now) / dayMs));
    return (
      <label className="custom-term">
        Keep lending for{" "}
        <input
          type="number"
          min={Math.ceil(termMs / dayMs)}
          className="text-input num short"
          value={days}
          onChange={(e) => {
            const n = Number(e.target.value);
            onChange(
              e.target.value === "" || !Number.isFinite(n)
                ? null
                : now + n * dayMs,
            );
          }}
        />{" "}
        days (minutes on the devnet)
      </label>
    );
  }
  return (
    <label className="custom-term">
      Keep lending until{" "}
      <input
        type="date"
        min={isoDay(now + termMs)}
        value={until === null ? "" : isoDay(until)}
        onChange={(e) => {
          onChange(endOfDay(e.target.value));
        }}
      />
    </label>
  );
}

function Quote({
  price,
  principal,
  ratio,
  config,
}: {
  price: PriceView | null;
  principal: bigint;
  ratio: number;
  config: AppConfig;
}) {
  if (price === null)
    return (
      <p className="muted">
        No published price yet: the ADA a borrower locks is set when they take
        the offer.
      </p>
    );
  const lock = collateralFor(principal, ratio, MIN_COLLATERAL_LOVELACE, price);
  return (
    <p className="num">
      A borrower would lock about <b>{formatAda(lock, 0)}</b> today (1 ADA ={" "}
      {price.adaPrice.toFixed(2)} {config.principal.ticker}, published by the
      protocol). The amount is set at the price of the day they borrow.
    </p>
  );
}

/** The lender's offers: waiting for a borrower, or expired. */
function YourOffers({
  address,
  config,
}: {
  address: string;
  config: AppConfig;
}) {
  const { now } = useDeps();
  const mine = useApi((a) => a.portfolio([address]), `portfolio:${address}`, {
    pollMs: 20_000,
  });
  const { decimals, ticker } = config.principal;
  return (
    <section className="stack" aria-label="Your offers">
      <h2 className="display">Your offers</h2>
      <Load value={mine} skeleton={<Skeleton lines={2} height={40} />}>
        {({ items }) => {
          const offers = items.filter(
            (i) => i.side === "lender" && i.position.state === "offer",
          );
          if (offers.length === 0)
            return (
              <p className="muted">
                None yet. Your offers show here until someone borrows.
              </p>
            );
          return (
            <ul className="offer-list">
              {offers.map(({ position: p }) => {
                const s = statusOf(p, "lender", true, {
                  now: now(),
                  dayMs: config.dayMs,
                  ticker,
                  decimals,
                  tok: (n) => `${formatWhole(n, decimals)} ${ticker}`,
                  ada: (n) => formatAda(n, 0),
                });
                return (
                  <li
                    key={p.id}
                    className="card offer-line"
                    data-position-id={p.id}
                  >
                    <span className="num">
                      <b>
                        {formatWhole(p.terms.principalAmount, decimals)}{" "}
                        {ticker}
                      </b>{" "}
                      · {termWords(p.terms.termMs, config.dayMs)} ·{" "}
                      {ratioText(p.terms.ratioBps)} · {s.pill}
                    </span>
                    <Link
                      className="btn btn-secondary"
                      to={`/positions/${p.id}`}
                    >
                      Open
                    </Link>
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Load>
    </section>
  );
}
