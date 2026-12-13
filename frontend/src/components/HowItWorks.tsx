import { useState } from "react";
import { usePrice } from "../app/useMarket";
import { Sheet } from "./Sheet";
import { Facts } from "./ui";

/** The "?" sheet: the product in five lines (spec/v1.md section 1), a what-if slider, a short FAQ. */
export function HowItWorks({ close }: { close: () => void }) {
  const price = usePrice();
  const [drop, setDrop] = useState(50);
  // A 300% loan: 500 tUSDC against ADA worth 1,500 when taken.
  const worth = 1500 * (1 - drop / 100);
  return (
    <Sheet title="How it works" onClose={close}>
      <ol className="steps" aria-label="How a loan works">
        <li>A lender posts an offer.</li>
        <li>A borrower locks ADA and gets tUSDC.</li>
        <li>The locked ADA stays staked; its rewards go to the lender.</li>
        <li>The borrower repays the same amount and gets the ADA back.</li>
        <li>Each side is a token you can send.</li>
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
        <div aria-live="polite">
          <Facts
            label="A 500 tUSDC loan against $1,500 of ADA"
            rows={[
              {
                label: "ADA now worth",
                value: `$${Math.round(worth).toLocaleString("en-US")}`,
              },
              { label: "You owe", value: "500 tUSDC" },
              {
                label: "Sold",
                value: "Nothing",
                tip:
                  worth >= 500
                    ? "You repay 500 and get all the ADA back."
                    : "You may repay, or keep the tUSDC and let the lender take the ADA.",
              },
            ]}
          />
        </div>
        {price.state === "ready" && price.data !== null && (
          <p className="small muted">
            Today: 1 ADA = {price.data.adaPrice.toFixed(2)} tUSDC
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
          while it is locked.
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
