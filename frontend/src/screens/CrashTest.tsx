import { useId, useState } from "react";
import { useConfig } from "../app/useMarket";
import { formatPct, formatUsd } from "../lib/format";
import {
  crashOutcome,
  DEFAULT_LOAN_SIZE,
  TYPICAL_LIQUIDATION_PCT,
} from "../lib/loan";

export default function CrashTest() {
  const config = useConfig();
  const [drop, setDrop] = useState(0);
  const sliderId = useId();
  const outcome = crashOutcome(drop);
  const price = config.state === "ready" ? config.data.adaUsd : null;
  return (
    <>
      <h1>Crash test</h1>
      <p className="muted">
        Both loans are {DEFAULT_LOAN_SIZE}% of the ADA's value. Drag to crash
        the price.
      </p>
      <div className="card section">
        <div className="field">
          <label htmlFor={sliderId}>ADA price drop: {drop}%</label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={90}
            step={5}
            value={drop}
            aria-valuetext={`${String(drop)}% drop`}
            onChange={(e) => {
              setDrop(Number(e.target.value));
            }}
          />
        </div>
        {price !== null && (
          <p className="num">
            {formatUsd(price)} → {formatUsd(price * (1 - drop / 100))}
          </p>
        )}
      </div>
      <div className="grid section" aria-live="polite">
        <section className="card">
          <h2>Typical DeFi loan</h2>
          {outcome.defiLiquidated ? (
            <p className="big orange">Liquidated</p>
          ) : (
            <p className="big">Safe for now</p>
          )}
          <p className="muted">
            Sold off at a {formatPct(outcome.liquidationDropPct, 0)} drop, when
            the loan reaches {TYPICAL_LIQUIDATION_PCT}% of the ADA's value.
          </p>
        </section>
        <section className="card">
          <h2>YieldLoan</h2>
          <p className="big green">Safe</p>
          <p className="muted">
            No price, no liquidation. Repay on time and get all your ADA back.
          </p>
        </section>
      </div>
    </>
  );
}
