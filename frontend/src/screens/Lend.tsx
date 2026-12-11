import { useState } from "react";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, useStakingApy } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { CancelOffer } from "../components/CancelOffer";
import { Load, Segmented, Skeleton, Switch, WithPrice } from "../components/ui";
import type { PricedConfig } from "../lib/api/schemas";
import { formatLeft, formatUnits, formatWhole } from "../lib/format";
import { lendCheck, lendMessage, quotedPrincipal } from "../lib/lendForm";
import { collateralFor, LOAN_SIZES, lendReadout, repayFor } from "../lib/loan";
import {
  customTerm,
  DAY_MS,
  defaultLoanSize,
  isoDay,
  termLabel,
  termPresets,
  termWords,
} from "../lib/terms";

/** How long a new offer stays open. */
const OFFER_OPEN_MS = 7 * DAY_MS;

export default function Lend() {
  const config = useConfig();
  return (
    <>
      <div>
        <h1 className="display h-page">Lend tUSDC. Earn staking rewards.</h1>
        <p className="lede">
          Borrowers lock ADA that stays staked. Its rewards are your interest.
        </p>
      </div>
      <Load value={config} skeleton={<Skeleton lines={8} height={28} />}>
        {(c) => (
          <WithPrice config={c}>{(p) => <LendBody config={p} />}</WithPrice>
        )}
      </Load>
      <section className="card earn-card">
        <p>
          <b>Earn pool, coming soon.</b> Lend into a pool instead of one offer
          at a time.
        </p>
      </section>
    </>
  );
}

function LendBody({ config }: { config: PricedConfig }) {
  const { env, now } = useDeps();
  const { wallet, funds, open } = useWallet();
  const { start } = useTx();
  const staking = useStakingApy();
  const [demo, setDemo] = useState(false);
  const presets = termPresets(env.network, config.params, demo);
  const first = presets.find((p) => p.id === "3m") ?? presets[0];
  const [amount, setAmount] = useState("500");
  const [termMs, setTermMs] = useState<number | null>(first?.ms ?? null);
  const [custom, setCustom] = useState(false);
  const [size, setSize] = useState<number>(first?.defaultLoanSizePct ?? 40);
  const [extra, setExtra] = useState(0);
  const { decimals, ticker } = config.principal;
  const balance = funds?.state === "ready" ? funds.data.principal : null;
  const term =
    custom || presets.some((p) => p.ms === termMs)
      ? termMs
      : (first?.ms ?? null);

  const check = lendCheck({
    amountText: amount,
    decimals,
    minPrincipal: BigInt(config.params.minPrincipal),
    termMs: term,
    extraPct: extra,
    wallet: wallet
      ? { stakeAddress: wallet.stakeAddress, principalBalance: balance }
      : null,
  });
  const principal = quotedPrincipal(check) ?? 0n;
  const quoteTerm = term ?? 0;
  const r = lendReadout({
    principal,
    adaUsd: config.adaUsd,
    loanSizePct: size,
    extraRepayPct: extra,
    termMs: quoteTerm || DAY_MS,
    stakingApyPct: staking.apy,
    decimals,
  });
  const def = defaultLoanSize(quoteTerm || 91 * DAY_MS);
  const message = lendMessage(check, ticker, decimals);
  const amt = `${formatWhole(principal, decimals)} ${ticker}`;

  const pickTerm = (ms: number) => {
    setCustom(false);
    setTermMs(ms);
    setSize(defaultLoanSize(ms));
  };
  const post = () => {
    if (check.kind === "no-wallet") {
      open();
      return;
    }
    if (check.kind !== "ready" || term === null) return;
    start({
      kind: "createOffer",
      terms: {
        principalAmount: check.principal,
        repayAmount: repayFor(check.principal, extra),
        collateralLovelace: collateralFor(
          check.principal,
          config.adaUsd,
          size,
          decimals,
        ),
        durationMs: term,
      },
      expiresAt: now() + OFFER_OPEN_MS,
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
                aria-invalid={message !== null && check.kind !== "checking"}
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
            {presets.length === 0 ? null : (
              <div
                role="radiogroup"
                aria-labelledby="term-label"
                className="segmented"
              >
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={!custom && term === p.ms}
                    onClick={() => {
                      pickTerm(p.ms);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  role="radio"
                  aria-checked={custom}
                  onClick={() => {
                    setCustom(true);
                  }}
                >
                  Custom
                </button>
              </div>
            )}
            {custom && (
              <label className="custom-term">
                Ends on{" "}
                <input
                  type="date"
                  min={isoDay(now() + config.params.minDurationMs)}
                  max={isoDay(now() + config.params.maxDurationMs)}
                  value={isoDay(now() + (term ?? config.params.minDurationMs))}
                  onChange={(e) => {
                    const ms = customTerm(e.target.value, now(), config.params);
                    if (ms !== null) {
                      setTermMs(ms);
                      setSize(defaultLoanSize(ms));
                    }
                  }}
                />{" "}
                <span className="muted">({termLabel(quoteTerm)})</span>
              </label>
            )}
            {env.network === "devnet" && (
              <Switch checked={demo} onChange={setDemo}>
                Demo terms
              </Switch>
            )}
          </div>
          <div className="field">
            <span className="strong">3 · Loan size</span>
            <Segmented
              label="Loan size"
              options={LOAN_SIZES.map((s) => ({
                value: s,
                label: `${String(s)}%`,
              }))}
              value={size}
              onChange={setSize}
            />
            <div className="hint-row">
              <span className="muted">Lower is safer for you.</span>
              {size > def && (
                <span className="pill pill--warn">
                  Riskier: ADA can fall {100 - size}% before this loan is under
                  water
                </span>
              )}
            </div>
          </div>
          <details className="field">
            <summary className="strong">
              4 · Advanced: extra repayment ({extra}%)
            </summary>
            <p className="muted">
              Ask borrowers to repay a little more, 0–5%. Offers with extra fill
              more slowly.
            </p>
            <input
              type="range"
              min="0"
              max="5"
              step="0.5"
              value={extra}
              aria-label="Extra repayment, percent"
              onChange={(e) => {
                setExtra(Number(e.target.value));
              }}
            />
          </details>
        </form>
        <section className="card readout" aria-label="What you earn">
          <span className="eyebrow muted">YOU EARN</span>
          <div className="apr-row">
            <span className="display num apr" key={r.aprPct.toFixed(1)}>
              ≈ {r.aprPct.toFixed(1)}%
            </span>
            <span className="display apr-unit">/yr</span>
            <span className="pill pill--reward">paid in staking rewards</span>
          </div>
          <p className="num">
            About{" "}
            <b>
              {formatUnits(r.earn, decimals, 1)} {ticker}-worth
            </b>{" "}
            over {termWords(quoteTerm || DAY_MS)}.
            {staking.estimate &&
              " (estimate: the staking yield isn't live yet)"}
          </p>
          <div className="readout-lines num">
            <div>
              Borrower locks <b>{formatWhole(r.collateralLovelace, 6)} ADA</b>{" "}
              (≈ ${Math.round(r.collateralUsd).toLocaleString("en-US")}).
            </div>
            <div>
              Walk-away price <b>${r.walkAway.toFixed(2)}</b> per ADA. Below it,
              a borrower may keep the {ticker} and leave you the ADA.
            </div>
            <div>
              If ADA drops 50%, you still hold{" "}
              {formatWhole(r.collateralLovelace, 6)} ADA worth $
              {Math.round(r.halfUsd).toLocaleString("en-US")} against {amt}{" "}
              lent.
            </div>
          </div>
          <TryPrice
            collateral={r.collateralLovelace}
            principal={principal}
            config={config}
          />
          <p className="small muted">
            Some rewards land 2–3 epochs after the loan closes. No protocol fee.
          </p>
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
      {wallet && <OpenOffers address={wallet.address} config={config} />}
    </>
  );
}

function TryPrice({
  collateral,
  principal,
  config,
}: {
  collateral: bigint;
  principal: bigint;
  config: PricedConfig;
}) {
  const [price, setPrice] = useState(config.adaUsd);
  const worth = (Number(collateral) / 1e6) * price;
  const lent = Number(principal) / 10 ** config.principal.decimals;
  return (
    <details className="whatif">
      <summary>Try a price</summary>
      <label className="whatif-row">
        <span>ADA price</span>
        <span className="num strong">${price.toFixed(2)}</span>
        <input
          type="range"
          min={Math.max(0.01, config.adaUsd * 0.1).toFixed(2)}
          max={(config.adaUsd * 2).toFixed(2)}
          step="0.01"
          value={price}
          aria-label="Try an ADA price"
          onChange={(e) => {
            setPrice(Number(e.target.value));
          }}
        />
      </label>
      <p aria-live="polite">
        At ${price.toFixed(2)} the locked ADA is worth $
        {Math.round(worth).toLocaleString("en-US")}
        {worth >= lent
          ? `, more than the ${Math.round(lent).toLocaleString("en-US")} lent.`
          : `, less than the ${Math.round(lent).toLocaleString("en-US")} lent: the borrower may walk away and leave you the ADA.`}
      </p>
    </details>
  );
}

function OpenOffers({
  address,
  config,
}: {
  address: string;
  config: PricedConfig;
}) {
  const { now } = useDeps();
  const mine = useApi(
    (a) => a.offers({ lender: address }),
    `offers:lender:${address}`,
    { pollMs: 20_000 },
  );
  const { decimals, ticker } = config.principal;
  return (
    <section className="stack" aria-label="Your open offers">
      <h2 className="display">Your open offers</h2>
      <Load value={mine} skeleton={<Skeleton lines={2} height={40} />}>
        {({ offers }) =>
          offers.length === 0 ? (
            <p className="muted">
              None yet. Your posted offers show here until someone borrows.
            </p>
          ) : (
            <ul className="offer-list">
              {offers.map((o) => {
                const amt = `${formatWhole(o.principalAmount, decimals)} ${ticker}`;
                return (
                  <li key={o.name} className="card offer-line">
                    <span className="num">
                      <b>{amt}</b> · {termLabel(o.durationMs)} ·{" "}
                      {o.loanSizePct === null
                        ? "—"
                        : `${String(Math.round(o.loanSizePct))}%`}{" "}
                      ·{" "}
                      {o.expiresAt === null
                        ? "not indexed yet"
                        : o.expiresAt <= now()
                          ? "expired"
                          : `expires in ${formatLeft(o.expiresAt, now())}`}
                    </span>
                    <CancelOffer offer={o} amount={amt} />
                  </li>
                );
              })}
            </ul>
          )
        }
      </Load>
    </section>
  );
}
