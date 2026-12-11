import { Link } from "react-router";
import { useStakingApy } from "../app/useMarket";
import { BarChart } from "../components/charts/BarChart";
import { formatPct } from "../lib/format";
import { DEFAULT_LOAN_SIZE, LOAN_SIZES, yearlyRatePct } from "../lib/loan";

const ROLES = [
  [
    "Borrower",
    "Locks ADA and gets tUSDC now. Repays on time and gets the ADA back.",
  ],
  ["Contract", "Holds the ADA. Never sells it, whatever the price does."],
  ["Lender", "Lends tUSDC. Earns the staking rewards of the locked ADA."],
] as const;

export default function HowItWorks() {
  const { apy } = useStakingApy();
  return (
    <>
      <h1>Borrow against your ADA. No liquidation.</h1>
      <p className="muted">The lender is paid by your ADA's staking rewards.</p>

      <ol className="flow" aria-label="How a loan works">
        <li className="card surface">
          <strong>Borrower</strong>
          <span className="muted">locks ADA →</span>
        </li>
        <li className="card flow-contract">
          <strong>YieldLoan contract</strong>
          <span className="muted">rewards go to the lender</span>
        </li>
        <li className="card surface">
          <strong>Lender</strong>
          <span className="muted">← lends tUSDC</span>
        </li>
      </ol>

      <div className="grid">
        {ROLES.map(([name, text]) => (
          <section key={name} className="card">
            <h2>{name}</h2>
            <p>{text}</p>
          </section>
        ))}
      </div>

      <section className="card section">
        <h2>Cost per year</h2>
        <BarChart
          ariaLabel="Borrower's cost per year by loan size"
          format={(v) => formatPct(v, 1)}
          bars={LOAN_SIZES.map((s) => ({
            label: `${String(s)}% loan size`,
            value: yearlyRatePct(apy, s),
            highlight: s === DEFAULT_LOAN_SIZE,
          }))}
        />
        <p className="label">
          The staking rewards you give up, from the last 10 epochs (
          {formatPct(apy)} a year).
        </p>
      </section>

      <p className="section">
        <Link to="/borrow" className="button">
          Borrow
        </Link>
      </p>
    </>
  );
}
