import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useDeps } from "../app/deps";
import { useTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, usePools, usePrice } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { AmountInput } from "../components/AmountInput";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { FaucetNudge } from "../components/Faucet";
import { StatusChip } from "../components/Chip";
import { between, easeOut, prefersReducedMotion } from "../components/CountUp";
import { InfoTooltip } from "../components/InfoTooltip";
import { LabelValues, type LabelValueRow } from "../components/LabelValue";
import { Ribbon } from "../components/Ribbon";
import { RiskMeter } from "../components/RiskMeter";
import { SegmentedControl } from "../components/SegmentedControl";
import { Select } from "../components/Select";
import { Load, Skeleton } from "../components/ui";
import { amountProblem } from "../lib/amountInput";
import type { AppConfig, PriceView } from "../lib/api/schemas";
import { formatAda, formatWhen, formatWhole, parseUnits } from "../lib/format";
import {
  lendCheck,
  lendMessage,
  postBlockedLabel,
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
import { lenderShareText } from "../lib/tx/summary";
import {
  compressedDays,
  daysWords,
  endOfDay,
  isoDay,
  termWords,
} from "../lib/terms";
import "./Lend.css";

/** How long a new offer stays open, in network days (Keep lending: until its date). */
export const OFFER_OPEN_DAYS = 30;
/** The lender's floor (spec 3, `min_collateral_lovelace`): never lock less, whatever the price. */
export const MIN_COLLATERAL_LOVELACE = 5_000_000n;

export default function Lend() {
  const config = useConfig();
  const share =
    config.state === "ready"
      ? String(100 - config.data.settings.treasuryShareBps / 100)
      : null;
  return (
    <>
      <div className="lend-head">
        <h1>Lend tUSDC, earn ADA rewards</h1>
        {share !== null && (
          <p className="muted">
            The borrower&rsquo;s locked ADA keeps staking. You get {share}% of
            its rewards.
          </p>
        )}
      </div>
      <Load value={config} skeleton={<Skeleton lines={8} height={28} />}>
        {(c) => <LendBody config={c} />}
      </Load>
    </>
  );
}

/** Three compact choices (owner decision, 12 Dec); one hint line for the selected one. */
const END_OPTIONS: { value: EndChoice; label: string }[] = [
  { value: "payBack", label: "Pay back" },
  { value: "keepLending", label: "Keep lending" },
  { value: "renewable", label: "Auto-renew" },
];

/** The one line under the end-of-term choices. */
export function endHint(
  end: EndChoice,
  until: number | null,
  dayMs: number,
): string {
  switch (end) {
    case "payBack":
      return "The borrower repays and the loan ends.";
    case "keepLending":
      return until === null
        ? "Repayments go back on offer until the date you pick."
        : `Repayments go back on offer until ${formatWhen(until, dayMs)}.`;
    case "renewable":
      return "Renews each term until either side gives notice.";
  }
}

/** Who a payout goes to: the lender token's holder (recommended), or a fixed address. */
type PayTo = "holder" | "fixed";
const PAY_TO_OPTIONS = [
  { value: "holder", label: "Whoever holds the lender token" },
  { value: "fixed", label: "A fixed address" },
] as const;

/**
 * A summary figure that eases to its new value (220ms, as in the design) when a choice
 * changes; the first value and every value under reduced motion show at once.
 */
export function useTween(value: number | null, ms = 220): number | null {
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (
      value === null ||
      from === null ||
      from === value ||
      prefersReducedMotion() ||
      typeof requestAnimationFrame !== "function"
    ) {
      setShown(value);
      return;
    }
    // Timed from the first frame's own clock (a test DOM's frame clock is not performance.now).
    let t0: number | null = null;
    let raf = 0;
    const step = (t: number) => {
      t0 ??= t;
      const p = Math.min(1, Math.max(0, (t - t0) / ms));
      setShown(p >= 1 ? value : between(from, value, easeOut(p)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [value, ms]);
  return shown;
}

function LendBody({ config }: { config: AppConfig }) {
  const { now } = useDeps();
  const { wallet, funds, open } = useWallet();
  const { start } = useTx();
  const price = usePrice();
  // No pool picker (owner decision, 12 Dec): new offers use the protocol's default pool, which
  // the backend lists first (DEFAULT_POOL).
  const pools = usePools();
  const { presets, dayMs, settings } = config;
  const { decimals, ticker } = config.principal;
  // The landing calculator can suggest editable terms only. Prices, payouts,
  // wallet connection and transaction review all stay under the app's control.
  const [params] = useSearchParams();
  const [amount, setAmount] = useState(() => {
    const value = params.get("amount") ?? "";
    return /^(?:[1-9]\d{2,5}|1000000)$/.test(value) ? value : "500";
  });
  const [days, setDays] = useState(
    () =>
      presets.termDays.find((d) => String(d) === params.get("days")) ??
      presets.termDays[1] ??
      presets.termDays[0] ??
      30,
  );
  const [ratio, setRatio] = useState(
    () =>
      presets.ratioBps.find((r) => String(r / 100) === params.get("ratio")) ??
      presets.ratioBps[1] ??
      presets.ratioBps[0] ??
      30_000,
  );
  const [end, setEnd] = useState<EndChoice>("payBack");
  const [until, setUntil] = useState<number | null>(null);
  const [rewardsMode, setRewardsMode] = useState<PayTo>("holder");
  const [proceedsMode, setProceedsMode] = useState<PayTo>("holder");
  const [rewardsTo, setRewardsTo] = useState("");
  const [proceedsTo, setProceedsTo] = useState("");
  const pool =
    pools.state === "ready" ? (pools.data.pools[0]?.id ?? null) : null;
  const termMs = days * dayMs;
  const t = now();
  const balance = funds?.state === "ready" ? funds.data.principal : null;
  // "Whoever holds the lender token" sends no address (null in the datum).
  const rewardsAddr = rewardsMode === "fixed" ? rewardsTo : "";
  const proceedsAddr = proceedsMode === "fixed" ? proceedsTo : "";

  const check = lendCheck({
    paused: settings.paused,
    amountText: amount,
    decimals,
    minPrincipal: settings.minPrincipal,
    termMs,
    now: t,
    end,
    until,
    rewardsTo: rewardsAddr,
    proceedsTo: proceedsAddr,
    pool,
    loanAddress: config.deployment.loan.address,
    wallet: wallet ? { principalBalance: balance } : null,
  });
  const problem = amountProblem({
    text: amount,
    decimals,
    min: settings.minPrincipal,
    max: balance,
  });
  // Quote what was typed even while another field blocks posting.
  const principal =
    quotedPrincipal(check) ?? parseUnits(amount, decimals) ?? 0n;
  // Keep lending with no date yet: ask for one; the "too early" line waits for a date.
  const blocked =
    check.kind === "bad-until" && until === null && problem === null
      ? "Pick a date"
      : postBlockedLabel(check, problem, ticker, decimals);
  // The one line in the summary: a state that blocks the whole form (paused, still loading),
  // otherwise what the collateral covers.
  const formNote =
    check.kind === "paused" ||
    check.kind === "checking" ||
    check.kind === "no-pool"
      ? lendMessage(check, ticker, decimals, dayMs)
      : null;
  const risk = riskFor(config.risk, ratio, days);
  const yieldPct = estYieldPct(config.stakingRateEstimatePct, ratio);
  const protocolPct = settings.treasuryShareBps / 100;
  const priceNow = price.state === "ready" ? price.data : null;
  // No amount yet: no lock to show (it read "~5 ADA", the floor, for an empty field).
  const lock =
    priceNow === null || principal === 0n
      ? null
      : collateralFor(principal, ratio, MIN_COLLATERAL_LOVELACE, priceNow);
  const shownYield = useTween(yieldPct) ?? yieldPct;
  const shownLock = useTween(lock === null ? null : Number(lock));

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
        rewardsTo: rewardsAddr.trim() || null,
        proceedsTo: proceedsAddr.trim() || null,
      },
      expiresAt:
        check.end.kind === "keepLending"
          ? check.end.until
          : t + OFFER_OPEN_DAYS * dayMs,
      pool,
    });
  };

  const amountHint =
    balance !== null
      ? `Wallet ${formatWhole(balance, decimals)} ${ticker} · min ${formatWhole(settings.minPrincipal, decimals)}`
      : `Min ${formatWhole(settings.minPrincipal, decimals)} ${ticker}`;

  return (
    <>
      <div className="lend-grid">
        <form
          className="yl-card lend-form"
          aria-label="New offer"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            post();
          }}
        >
          <AmountInput
            id="amt"
            label="Amount"
            value={amount}
            onChange={setAmount}
            decimals={decimals}
            ticker={ticker}
            min={settings.minPrincipal}
            max={balance}
            hint={amountHint}
          />
          {check.kind === "exceeds-balance" && <FaucetNudge asset="usdc" />}
          <div className="lend-field">
            <h2 className="lend-label">Term</h2>
            <SegmentedControl
              label="Term"
              options={presets.termDays.map((d) => ({
                value: d,
                label: daysWords(d),
              }))}
              value={days}
              onChange={setDays}
            />
            {compressedDays(dayMs) && (
              <p className="lend-hint">1 day = 1 minute on the devnet.</p>
            )}
          </div>
          <div className="lend-field">
            <h2 className="lend-label">
              Collateral
              <InfoTooltip label="collateral">
                The borrower locks ADA worth this much of the loan, priced once
                when the loan opens. Higher is safer for you; lower fills
                faster.
              </InfoTooltip>
            </h2>
            <SegmentedControl
              label="Collateral"
              options={presets.ratioBps.map((r) => ({
                value: r,
                label: ratioText(r),
              }))}
              value={ratio}
              onChange={setRatio}
            />
          </div>
          <div className="lend-field">
            <h2 className="lend-label">At the end of the term</h2>
            <SegmentedControl
              label="At the end of the term"
              options={END_OPTIONS}
              value={end}
              onChange={setEnd}
            />
            <p className="lend-hint" data-testid="end-hint" aria-live="polite">
              {endHint(end, until, dayMs)}
            </p>
            {end === "keepLending" && (
              <UntilInput
                dayMs={dayMs}
                now={t}
                termMs={termMs}
                until={until}
                onChange={setUntil}
                error={
                  check.kind === "bad-until" && until !== null
                    ? lendMessage(check, ticker, decimals, dayMs)
                    : null
                }
              />
            )}
          </div>
          <details className="lend-advanced">
            <summary>Advanced · payouts</summary>
            <div className="lend-payouts">
              <PayoutField
                id="rewards-to"
                label="Rewards go to"
                addressLabel="Send rewards to"
                mode={rewardsMode}
                onMode={setRewardsMode}
                value={rewardsTo}
                onChange={setRewardsTo}
                error={
                  check.kind === "bad-address" && check.field === "rewardsTo"
                    ? check.why
                    : null
                }
              />
              <PayoutField
                id="proceeds-to"
                label="Repayment goes to"
                addressLabel="Send repayments to"
                mode={proceedsMode}
                onMode={setProceedsMode}
                value={proceedsTo}
                onChange={setProceedsTo}
                error={
                  check.kind === "bad-address" && check.field === "proceedsTo"
                    ? check.why
                    : null
                }
              />
            </div>
          </details>
        </form>
        <Card raised className="lend-summary" aria-label="Your offer">
          <div className="lend-ribbon">
            <Ribbon height={88} strokeWidth={1.8} />
          </div>
          <div className="lend-earn">
            <h2 className="lend-label">
              You earn
              <InfoTooltip label="the yield">
                In ADA, only while lent. An estimate from today&rsquo;s staking
                rate, never guaranteed.
              </InfoTooltip>
            </h2>
            <p className="lend-yield" data-testid="yield">
              <span className="yl-fig num">~{formatPct(shownYield)}</span>
              <span className="yl-unit">/yr</span>
            </p>
            <p className="lend-hint">in ADA, while lent</p>
          </div>
          <LabelValues
            label="Offer facts"
            closed
            rows={[
              {
                label: "Risk",
                value: <RiskMeter risk={risk} />,
                tip: risk
                  ? `${capitalize(riskLine(risk))}. Back-test since Apr 2018: ${formatPct(risk.defaultPct)} defaulted, worst fall ${formatPct(risk.worstFallPct)}.`
                  : undefined,
                testId: "risk-line",
              },
              principal === 0n
                ? { label: "Borrower locks", value: "—", testId: "lock" }
                : lockRow(priceNow, shownLock, config),
              { label: "Term", value: termWords(termMs, dayMs) },
              {
                label: "Your share",
                value: lenderShareText(settings.treasuryShareBps),
                tip: `${String(protocolPct)}% of rewards goes to the protocol. Borrowers pay nothing.`,
                testId: "share",
              },
            ]}
          />
          {formNote ? (
            <p id="lend-msg" className="lend-note" role="status">
              {formNote}
            </p>
          ) : (
            risk && (
              <p className="lend-note num">{capitalize(riskLine(risk))}.</p>
            )
          )}
          <Button
            importance="primary"
            wide
            data-testid="post-offer"
            disabledReason={blocked}
            onClick={post}
          >
            {check.kind === "no-wallet" ? "Connect wallet" : "Post offer"}
          </Button>
        </Card>
      </div>
      {wallet && <YourOffers address={wallet.address} config={config} />}
    </>
  );
}

/** One payout: a choice (the token holder, or a fixed address) and the address when fixed. */
function PayoutField({
  id,
  label,
  addressLabel,
  mode,
  onMode,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  /** the address input's accessible name ("Send rewards to") */
  addressLabel: string;
  mode: PayTo;
  onMode: (m: PayTo) => void;
  value: string;
  onChange: (v: string) => void;
  error: string | null;
}) {
  const errId = `${id}-err`;
  return (
    <div className="lend-payout">
      <label className="lend-payout-label" htmlFor={`${id}-mode`}>
        {label}
      </label>
      <Select<PayTo>
        id={`${id}-mode`}
        label={label}
        value={mode}
        onChange={onMode}
        options={PAY_TO_OPTIONS}
      />
      {mode === "fixed" && (
        <>
          <input
            id={id}
            className={`lend-address mono${error ? " lend-address--err" : ""}`}
            aria-label={addressLabel}
            placeholder="addr_test1…"
            value={value}
            aria-invalid={error !== null}
            aria-describedby={error ? errId : undefined}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              onChange(e.target.value);
            }}
          />
          {error && (
            <p id={errId} className="yl-errline" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** "Keep lending until [date]"; on the devnet (1 day = 1 minute) a count of days instead. */
function UntilInput({
  dayMs,
  now,
  termMs,
  until,
  onChange,
  error,
}: {
  dayMs: number;
  now: number;
  termMs: number;
  until: number | null;
  onChange: (t: number | null) => void;
  /** why the date cannot be used yet (one line under it) */
  error: string | null;
}) {
  const errId = "until-err";
  const described = {
    "aria-invalid": error !== null && until !== null,
    "aria-describedby": error ? errId : undefined,
  };
  const field = compressedDays(dayMs) ? (
    <label className="lend-until">
      Keep lending for{" "}
      <input
        type="number"
        min={Math.ceil(termMs / dayMs)}
        className="lend-until-input num"
        value={until === null ? "" : String(Math.round((until - now) / dayMs))}
        {...described}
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
  ) : (
    <label className="lend-until">
      Keep lending until{" "}
      <input
        type="date"
        className="lend-until-input num"
        min={isoDay(now + termMs)}
        value={until === null ? "" : isoDay(until)}
        {...described}
        onChange={(e) => {
          onChange(endOfDay(e.target.value));
        }}
      />
    </label>
  );
  return (
    <>
      {field}
      {error && (
        <p id={errId} className="lend-hint" role="status">
          {error}
        </p>
      )}
    </>
  );
}

function lockRow(
  price: PriceView | null,
  lovelace: number | null,
  config: AppConfig,
): LabelValueRow {
  if (price === null || lovelace === null)
    return {
      label: "Borrower locks",
      value: "Set when they borrow",
      tip: "No published price yet: the ADA is set at the price of the day they borrow.",
      testId: "lock",
    };
  return {
    label: "Borrower locks",
    value: `~${formatAda(BigInt(Math.round(lovelace)), 0)}`,
    tip: `At 1 ADA = ${price.adaPrice.toFixed(2)} ${config.principal.ticker}, set when they borrow.`,
    testId: "lock",
  };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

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
    <section className="lend-offers" aria-label="Your offers">
      <h2>Your offers</h2>
      <Load value={mine} skeleton={<Skeleton lines={2} height={40} />}>
        {({ items }) => {
          const offers = items.filter(
            (i) => i.side === "lender" && i.position.state === "offer",
          );
          if (offers.length === 0)
            return <p className="muted">No offers yet.</p>;
          return (
            <ul className="lend-offer-list">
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
                    className="yl-card lend-offer"
                    data-position-id={p.id}
                  >
                    <b className="num">
                      {formatWhole(p.terms.principalAmount, decimals)} {ticker}
                    </b>{" "}
                    <span className="lend-offer-terms num">
                      {termWords(p.terms.termMs, config.dayMs)}
                      {" · "}
                      {ratioText(p.terms.ratioBps)}
                    </span>{" "}
                    <StatusChip tone={s.pill === "Expired" ? "ended" : "offer"}>
                      {s.pill}
                    </StatusChip>
                    <Link
                      className="yl-btn yl-btn--quiet yl-btn--sm lend-offer-open"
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
