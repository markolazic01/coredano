import { useId, useState } from "react";
import { useDeps } from "../app/deps";
import { useStartTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig, useStakingApy } from "../app/useMarket";
import { LineChart } from "../components/charts/LineChart";
import { protocolFee } from "../lib/tx/summary";
import { Load, LoanSizePicker, Rows, WithPrice } from "../components/ui";
import type { PricedConfig } from "../lib/api/schemas";
import {
  adaToLovelace,
  formatAda,
  formatDate,
  formatPct,
  formatTerm,
  formatToken,
  formatUsd,
} from "../lib/format";
import {
  atRiskPrice,
  borrowQuote,
  DEFAULT_LOAN_SIZE,
  pickOffer,
  termOptions,
} from "../lib/loan";

export default function Borrow() {
  const config = useConfig();
  return (
    <>
      <h1>Borrow</h1>
      <Load value={config}>
        {(c) => (
          <WithPrice config={c}>{(p) => <BorrowForm config={p} />}</WithPrice>
        )}
      </Load>
    </>
  );
}

function BorrowForm({ config }: { config: PricedConfig }) {
  const { env, now } = useDeps();
  const startTx = useStartTx();
  const { apy } = useStakingApy();
  const terms = termOptions(env.network, config.params);
  const [ada, setAda] = useState("2000");
  const [loanSize, setLoanSize] = useState(DEFAULT_LOAN_SIZE);
  const [term, setTerm] = useState(
    terms.find((t) => t >= 86_400_000) ?? terms[0] ?? 0,
  );
  const adaId = useId();
  const termId = useId();

  const offers = useApi((a) => a.offers({ term }), `offers:${String(term)}`);
  const prices = useApi((a) => a.adaPrice(180), "ada-price");
  const want = {
    collateralLovelace: adaToLovelace(Number(ada) || 0),
    loanSizePct: loanSize,
    durationMs: term,
  };
  const offer =
    offers.state === "ready" ? pickOffer(offers.data.offers, want) : undefined;
  const quote = offer ? borrowQuote(offer, apy, now()) : undefined;
  // spec/yieldloan.md, Fee: the borrower pays it from the principal when the loan opens.
  const fee = offer
    ? protocolFee(offer.principalAmount, offer.durationMs, config.params)
    : 0n;
  const tok = (n: bigint) =>
    formatToken(n, config.principal.decimals, config.principal.ticker);
  const risk = atRiskPrice(config.adaUsd, loanSize);

  return (
    <div className="lead">
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (offer) startTx({ kind: "acceptOffer", offer });
        }}
      >
        <div className="field">
          <label htmlFor={adaId}>ADA to lock</label>
          <input
            id={adaId}
            inputMode="decimal"
            value={ada}
            onChange={(e) => {
              setAda(e.target.value);
            }}
          />
        </div>
        <LoanSizePicker value={loanSize} onChange={setLoanSize} />
        <div className="field">
          <label htmlFor={termId}>Term</label>
          <select
            id={termId}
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
        <button type="submit" disabled={!offer}>
          Borrow
        </button>
      </form>

      <section className="card surface" aria-live="polite">
        {quote ? (
          <>
            <div className="label">You get</div>
            <div className="big">{tok(quote.youGet - fee)}</div>
            <Rows
              rows={[
                ["You lock", formatAda(quote.youLock, 0)],
                ["You repay", tok(quote.youRepay)],
                ["By", formatDate(quote.repayBy)],
                ["Cost per year", formatPct(quote.costPerYearPct)],
                ["Liquidation", <span className="green">Never</span>],
              ]}
            />
          </>
        ) : (
          <Load value={offers}>
            {() => (
              <p className="muted">
                No offer for this loan size and term yet. Try another.
              </p>
            )}
          </Load>
        )}
      </section>

      <section className="card span-all">
        <h2>ADA price, last 180 days</h2>
        <Load value={prices}>
          {(p) => (
            <LineChart
              ariaLabel="ADA price in US dollars over the last 180 days, with the price at which a typical DeFi loan of this size is liquidated"
              points={p.points.map((pt) => ({ t: pt.t, v: pt.usd }))}
              format={formatUsd}
              marker={{
                value: risk,
                label: `Typical DeFi loan liquidated below ${formatUsd(risk)}`,
              }}
            />
          )}
        </Load>
        <p className="label">
          Your YieldLoan is never liquidated, whatever the price.
        </p>
      </section>
    </div>
  );
}
