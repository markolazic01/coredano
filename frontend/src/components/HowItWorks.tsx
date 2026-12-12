import { useState } from "react";
import { usePrice } from "../app/useMarket";
import { Sheet } from "./Sheet";

/** The "?" sheet: the product in five lines (spec/v1.md section 1), a what-if slider, a short FAQ. */
export function HowItWorks({ close }: { close: () => void }) {
  const price = usePrice();
  const [drop, setDrop] = useState(50);
  // A 300% loan: 500 tUSDC against ADA worth 1,500 when taken.
  const worth = 1500 * (1 - drop / 100);
  return (
    <Sheet title="How it works" onClose={close}>
      <ol className="steps" aria-label="How a loan works">
        <li>
          <b>A lender posts an offer:</b> an amount, a collateral ratio, a term,
          and what happens at the end.
        </li>
        <li>
          <b>A borrower takes it:</b> locks ADA worth ratio × amount at the
          published price and gets the tUSDC.
        </li>
        <li>
          <b>While it runs,</b> the locked ADA earns staking rewards: 90% to the
          lender side, 10% to the protocol. The lender picks the pool; the
          borrower keeps the vote.
        </li>
        <li>
          <b>At the end,</b> the borrower repays the same amount and takes the
          ADA back. After the grace period, the lender may take the ADA.
        </li>
        <li>
          <b>Each side is a token.</b> Whoever holds it holds that side; send it
          to sell your way out.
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
            ? `A 500 tUSDC loan against ADA once worth $1,500: the ADA is now worth $${Math.round(worth).toLocaleString("en-US")}. Nothing is sold. You repay 500 and get it all back.`
            : `The ADA is now worth $${Math.round(worth).toLocaleString("en-US")}, less than the 500 owed. Nothing is sold: you may repay, or keep the tUSDC and let the lender take the ADA.`}
        </p>
        {price.state === "ready" && (
          <p className="small muted">
            Published price today: 1 ADA = {price.data.adaPrice.toFixed(2)}{" "}
            tUSDC.
          </p>
        )}
      </div>
      <h3 className="display">Questions</h3>
      <dl className="faq">
        <dt>Can my ADA be liquidated?</dt>
        <dd>
          No. The price is read only when a loan opens; nothing is ever sold.
        </dd>
        <dt>What does borrowing cost?</dt>
        <dd>
          No interest and no fee. Your ADA's staking rewards go to the lender
          while it is locked. You keep your vote.
        </dd>
        <dt>Can I repay early?</dt>
        <dd>No. Repayment opens a little before the due date.</dd>
        <dt>What if I miss the date?</dt>
        <dd>
          After the grace period the lender may take the ADA. You keep the
          tUSDC.
        </dd>
        <dt>Who publishes the price?</dt>
        <dd>
          The protocol, from at least two public sources, updated every few
          minutes.
        </dd>
      </dl>
    </Sheet>
  );
}
