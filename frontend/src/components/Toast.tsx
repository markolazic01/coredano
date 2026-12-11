import type { Network } from "../lib/env";
import { shortAddress } from "../lib/format";

interface Props {
  notice: { state: "pending" | "confirmed" | "slow"; txHash: string };
  network: Network;
  onClose: () => void;
}

const TEXT = {
  pending: "Sent. Waiting for the chain…",
  confirmed: "Done. Your screens are up to date.",
  slow: "Sent, but it is taking a while to show up. It will appear once confirmed.",
};

export function Toast({ notice, network, onClose }: Props) {
  const link =
    network === "preprod"
      ? `https://preprod.cardanoscan.io/transaction/${notice.txHash}`
      : null;
  return (
    <div className="toast" role="status" aria-live="polite">
      <p>{TEXT[notice.state]}</p>
      <p className="num">
        {link ? (
          <a href={link} target="_blank" rel="noreferrer">
            {shortAddress(notice.txHash)}
          </a>
        ) : (
          shortAddress(notice.txHash)
        )}
      </p>
      {notice.state !== "pending" && (
        <button type="button" className="secondary" onClick={onClose}>
          Close
        </button>
      )}
    </div>
  );
}
