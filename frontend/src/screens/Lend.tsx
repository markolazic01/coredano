import { useId, useState } from "react";
import { useDeps } from "../app/deps";
import { useStartTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, useStakingApy } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { BarChart } from "../components/charts/BarChart";
import { LoansTable } from "../components/LoansTable";
import { Load, LoanSizePicker, Rows, WithPrice } from "../components/ui";
import type { AppConfig, PricedConfig } from "../lib/api/schemas";
import {
  formatAda,
  formatPct,
  formatTerm,
  formatToken,
  parseUnits,
} from "../lib/format";
import {
  collateralFor,
  DEFAULT_LOAN_SIZE,
  repayFor,
  termOptions,
  yearlyRatePct,
} from "../lib/loan";

const OFFER_OPEN_MS = 7 * 86_400_000;

export default function Lend() {
  const config = useConfig();
  return (
    <>
      <h1>Lend</h1>
      <Load value={config}>
        {(c) => (
          <WithPrice config={c}>{(p) => <LendForm config={p} />}</WithPrice>
        )}
      </Load>
    </>
  );
}

function LendForm({ config }: { config: PricedConfig }) {
  const { env, now } = useDeps();
  const { wallet } = useWallet();
  const startTx = useStartTx();
  const { apy, points } = useStakingApy();
  const terms = termOptions(env.network, config.params);
  const [amount, setAmount] = useState("500");
  const [loanSize, setLoanSize] = useState(DEFAULT_LOAN_SIZE);
  const [term, setTerm] = useState(
    terms.find((t) => t >= 86_400_000) ?? terms[0] ?? 0,
  );
  const [extra, setExtra] = useState("0");
  const ids = { amount: useId(), term: useId(), extra: useId(), hint: useId() };
  const { decimals, ticker } = config.principal;

  const principal = parseUnits(amount, decimals);
  const extraPct = Number(extra);
  const valid =
    principal !== null &&
    principal >= BigInt(config.params.minPrincipal) &&
    Number.isFinite(extraPct) &&
    extraPct >= 0;
  const collateral = valid
    ? collateralFor(principal, config.adaUsd, loanSize, decimals)
    : null;
  const repay = valid ? repayFor(principal, extraPct) : null;
  const earn = yearlyRatePct(apy, loanSize, valid ? extraPct : 0, term);

  return (
    <div className="lead">
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || collateral === null || repay === null) return;
          startTx({
            kind: "createOffer",
            terms: {
              principalAmount: principal,
              repayAmount: repay,
              collateralLovelace: collateral,
              durationMs: term,
            },
            expiresAt: now() + OFFER_OPEN_MS,
          });
        }}
      >
        <div className="field">
          <label htmlFor={ids.amount}>Amount to lend ({ticker})</label>
          <input
            id={ids.amount}
            inputMode="decimal"
            value={amount}
            aria-describedby={ids.hint}
            aria-invalid={!valid}
            onChange={(e) => {
              setAmount(e.target.value);
            }}
          />
          <span id={ids.hint} className="label">
            At least{" "}
            {formatToken(BigInt(config.params.minPrincipal), decimals, ticker)}
          </span>
        </div>
        <LoanSizePicker value={loanSize} onChange={setLoanSize} />
        <div className="field">
          <label htmlFor={ids.term}>Term</label>
          <select
            id={ids.term}
            value={term}
            onChange={(e) => {
              setTerm(Number(e.target.value));
            }}
          >
            {terms.map((t) => (
              <option key={t} value={t}>
                {formatTerm(t)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={ids.extra}>Extra repayment (%)</label>
          <input
            id={ids.extra}
            inputMode="decimal"
            value={extra}
            onChange={(e) => {
              setExtra(e.target.value);
            }}
          />
        </div>
        <fieldset>
          <legend>Send rewards to</legend>
          <label className="radio">
            <input type="radio" name="rewards" defaultChecked /> My wallet
          </label>
          <label className="radio muted">
            <input type="radio" name="rewards" disabled /> Another address
            (planned)
          </label>
        </fieldset>
        <button type="submit" disabled={!valid}>
          Create offer
        </button>
      </form>

      <section className="card surface" aria-live="polite">
        <div className="label">You earn ≈</div>
        <div className="big">{formatPct(earn)} per year</div>
        <Rows
          rows={[
            [
              "Borrower locks",
              collateral === null ? "–" : formatAda(collateral, 0),
            ],
            [
              "You get back",
              repay === null ? "–" : formatToken(repay, decimals, ticker),
            ],
            ["Or, if not repaid", "the locked ADA"],
          ]}
        />
      </section>

      <section className="card span-all">
        <h2>Staking yield per epoch</h2>
        <BarChart
          ariaLabel="Cardano staking yield per year, for each of the last 10 epochs"
          format={(v) => formatPct(v)}
          bars={points.map((p, i) => ({
            label: String(p.epoch),
            value: p.apyPct,
            highlight: i === points.length - 1,
          }))}
        />
      </section>

      {wallet && <MyLending address={wallet.address} config={config} />}
    </div>
  );
}

function MyLending({
  address,
  config,
}: {
  address: string;
  config: AppConfig;
}) {
  const startTx = useStartTx();
  const loans = useApi((a) => a.loans(address), `loans:${address}`);
  return (
    <section className="card span-all">
      <h2>My loans</h2>
      <Load value={loans}>
        {(l) => (
          <LoansTable
            caption="Loans you made"
            loans={l.asLender}
            side="lender"
            config={config}
            onAction={(loan) => {
              startTx({ kind: "claimDefault", loan });
            }}
          />
        )}
      </Load>
    </section>
  );
}
