import type { ReactNode } from "react";
import { useAdaHistory } from "../app/useAdaHistory";
import { ADA_SOURCE } from "../lib/adaHistory";
import { PriceChart } from "./PriceChart";
import { Sheet } from "./Sheet";
import { Load, Skeleton } from "./ui";

/**
 * The ADA price history sheet, opened from the wallet card's price row (design frame "Borrow,
 * ADA price history"). Context only: `note` says which price the loans use (the protocol's).
 */
export function AdaPriceSheet({
  onClose,
  note,
}: {
  onClose: () => void;
  note: ReactNode;
}) {
  const history = useAdaHistory();
  return (
    <Sheet
      title="ADA price"
      subtitle={ADA_SOURCE}
      size="wide"
      onClose={onClose}
    >
      <Load
        value={history}
        skeleton={<Skeleton lines={6} height={36} label="Loading prices" />}
      >
        {(h) => <PriceChart history={h} initialRange="1Y" note={note} />}
      </Load>
    </Sheet>
  );
}
