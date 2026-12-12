import { useState } from "react";
import { useTx } from "../app/tx";
import type { OfferView } from "../lib/api/schemas";

/** Inline Cancel → "Withdraw 500 tUSDC? · Yes, withdraw / Keep", no modal (UX_SPEC.md section 4). */
export function CancelOffer({
  offer,
  amount,
}: {
  offer: OfferView;
  amount: string;
}) {
  const { start, pending } = useTx();
  const [asking, setAsking] = useState(false);
  if (pending.has(offer.name)) {
    return <span className="pill pill--neutral shimmer">Pending</span>;
  }
  if (!asking) {
    return (
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          setAsking(true);
        }}
      >
        Cancel
      </button>
    );
  }
  return (
    <span
      className="confirm-inline rise"
      role="group"
      aria-label="Confirm withdraw"
    >
      <span>Withdraw {amount}?</span>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          setAsking(false);
          start({ kind: "cancelOffer", offer }, { confirmed: true });
        }}
      >
        Yes, withdraw
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          setAsking(false);
        }}
      >
        Keep
      </button>
    </span>
  );
}
