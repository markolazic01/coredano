import { useState } from "react";
import { useConfig } from "../app/useMarket";
import { Sheet } from "./Sheet";

/** The "?" sheet: three steps, a what-if slider, a short FAQ (UX_SPEC.md section 2). */
export function HowItWorks({ close }: { close: () => void }) {
  const config = useConfig();
  const adaUsd = config.state === "ready" ? config.data.adaUsd : null;
  const [drop, setDrop] = useState(50);
  // A typical 40% loan: 500 tUSDC against ADA worth 1,250 at today's price.
  const worth = 1250 * (1 - drop / 100);
  return (
    <Sheet title="How it works" onClose={close}>
      <ol className="steps" aria-label="How a loan works">
        <li>
          <b>Lock ADA.</b> It stays staked in a contract nobody can sell from.
        </li>
        <li>
          <b>Get tUSDC.</b> A lender's offer pays you at once.
        </li>
        <li>
          <b>Repay the same amount, get your ADA back.</b> Your ADA's staking
          rewards were the lender's interest.
        </li>
      </ol>
      <div className="whatif-row card-inset">
        <label htmlFor="hiw-drop">If ADA drops {drop}%</label>
        <input
          id="hiw-drop"
          type="range"
          min="0"
          max="90"
          step="5"
          value={drop}
          onChange={(e) => {
            setDrop(Number(e.target.value));
          }}
        />
        <p aria-live="polite">
          {worth >= 500
            ? `A 500 tUSDC loan against ADA once worth $1,250: the ADA is now worth $${Math.round(worth).toLocaleString("en-US")}. Nothing is sold. You repay 500 and get it all back.`
            : `The ADA is now worth $${Math.round(worth).toLocaleString("en-US")}, less than the 500 owed. Nothing is sold: you may repay, or keep the tUSDC and let the lender claim the ADA.`}
        </p>
        {adaUsd !== null && (
          <p className="small muted">ADA today: ${adaUsd.toFixed(2)}.</p>
        )}
      </div>
      <h3 className="display">Questions</h3>
      <dl className="faq">
        <dt>Can my ADA be liquidated?</dt>
        <dd>No. There is no price oracle and no liquidation, ever.</dd>
        <dt>What does borrowing cost?</dt>
        <dd>
          Your ADA's staking rewards for the term (about 2%/yr), which go to the
          lender.
        </dd>
        <dt>What if I miss the repay window?</dt>
        <dd>The lender can claim the ADA. You keep the tUSDC.</dd>
        <dt>Is there a protocol fee?</dt>
        <dd>No.</dd>
      </dl>
    </Sheet>
  );
}
