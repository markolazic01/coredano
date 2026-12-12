// Test funds, drawn from useFaucet. Presentational and style-neutral: the redesign restyles the
// class names (faucet-*) without touching the logic.
import { useState } from "react";
import { useDeps } from "../app/deps";
import { useFaucet, type Faucet } from "../app/useFaucet";
import type { FaucetAsset } from "../lib/api/schemas";
import { friendlyError } from "../lib/errors";
import type { FaucetRow } from "../lib/faucet";
import { waitLabel } from "../lib/faucet";
import { formatWhole } from "../lib/format";
import { useNow } from "../app/useNow";
import { Sheet } from "./Sheet";
import { explorerUrl } from "./TxSheet";

const label = (asset: FaucetAsset, ticker: string) =>
  asset === "usdc" ? ticker : "tADA";
const decimalsOf = (f: Faucet, asset: FaucetAsset) =>
  asset === "usdc" ? (f.status?.usdc.decimals ?? 6) : 6;

/** The header chip: quiet, only where test funds exist; opens the sheet. */
export function FaucetChip() {
  const faucet = useFaucet();
  const [open, setOpen] = useState(false);
  if (!faucet.shown) return null;
  return (
    <>
      <button
        type="button"
        className="chip faucet-chip"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        Test funds
      </button>
      {open && (
        <FaucetSheet
          faucet={faucet}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The same sheet from the wallet menu, for phones (the header chip is hidden there). */
export function FaucetMenuItem() {
  const faucet = useFaucet();
  const [open, setOpen] = useState(false);
  if (!faucet.shown) return null;
  return (
    <>
      <button
        type="button"
        className="btn btn-quiet faucet-menu-item"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        Test funds
      </button>
      {open && (
        <FaucetSheet
          faucet={faucet}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

/** Two rows, tUSDC and tADA, each with its one action and a one-line state. */
export function FaucetSheet({
  faucet,
  onClose,
}: {
  faucet: Faucet;
  onClose: () => void;
}) {
  return (
    <Sheet title="Test funds" onClose={onClose} variant="dialog">
      <ul className="faucet-rows">
        {(["usdc", "ada"] as const).map((asset) => (
          <li key={asset} className="faucet-row">
            <FaucetRowView faucet={faucet} asset={asset} />
          </li>
        ))}
      </ul>
      {faucet.copied && (
        <p className="small muted" role="status">
          Address copied. Paste it in the faucet.
        </p>
      )}
    </Sheet>
  );
}

function FaucetRowView({
  faucet,
  asset,
}: {
  faucet: Faucet;
  asset: FaucetAsset;
}) {
  const row = faucet.row(asset);
  const ticker = label(asset, faucet.status?.usdc.ticker ?? "tUSDC");
  const amount =
    "amount" in row ? formatWhole(row.amount, decimalsOf(faucet, asset)) : null;
  return (
    <>
      <span className="faucet-asset">
        <span className="strong">{ticker}</span>
        {amount !== null && <span className="num"> · {amount}</span>}
      </span>
      <FaucetAction faucet={faucet} asset={asset} row={row} text="Get" />
      <FaucetLine faucet={faucet} row={row} />
    </>
  );
}

function FaucetAction({
  faucet,
  asset,
  row,
  text,
}: {
  faucet: Faucet;
  asset: FaucetAsset;
  row: FaucetRow;
  text: string;
}) {
  switch (row.kind) {
    case "get":
    case "error":
    case "sending":
      return (
        <button
          type="button"
          className="btn btn-secondary faucet-btn"
          disabled={row.kind === "sending"}
          onClick={() => {
            faucet.claim(asset);
          }}
        >
          {row.kind === "sending" ? "Sending…" : text}
        </button>
      );
    case "external":
      return (
        <button
          type="button"
          className="btn btn-secondary faucet-btn"
          title="Copies your address and opens the Cardano testnet faucet"
          onClick={() => {
            faucet.openExternal(row.url);
          }}
        >
          {text === "Get" ? "Faucet ↗" : `${text} ↗`}
        </button>
      );
    case "sent":
    case "cooling":
    case "unavailable":
      return null;
  }
}

/** The one-line state under a row: sent, cooling down, an error. */
function FaucetLine({ faucet, row }: { faucet: Faucet; row: FaucetRow }) {
  const { env } = useDeps();
  const now = useNow(30_000);
  switch (row.kind) {
    case "sent": {
      const url = explorerUrl(env.network, row.txHash);
      return (
        <span className="small faucet-line" role="status">
          Sent ✓
          {url && (
            <>
              {" "}
              <a href={url} target="_blank" rel="noreferrer">
                View
              </a>
            </>
          )}
        </span>
      );
    }
    case "cooling":
      return (
        <span className="small muted faucet-line">
          Cooling down · {waitLabel(row.until - now)}
        </span>
      );
    case "error":
      return (
        <span className="small field-error faucet-line" role="alert">
          {friendlyError(row.error).message}
        </span>
      );
    case "unavailable":
      return (
        <span className="small muted faucet-line">
          {faucet.status?.enabled === false ? "Not set up" : "Empty for now"}
        </span>
      );
    case "get":
    case "sending":
    case "external":
      return null;
  }
}

/**
 * An inline action where funds are missing (Lend: not enough tUSDC; Borrow: not enough ADA for
 * the collateral). Renders nothing where there is no faucet.
 */
export function FaucetNudge({ asset }: { asset: FaucetAsset }) {
  const faucet = useFaucet();
  if (!faucet.shown) return null;
  const row = faucet.row(asset);
  if (row.kind === "unavailable") return null;
  const ticker = label(asset, faucet.status?.usdc.ticker ?? "tUSDC");
  const text =
    row.kind === "external"
      ? "Get test ADA"
      : `Get ${formatWhole(row.amount, decimalsOf(faucet, asset))} test ${ticker}`;
  return (
    <span className="faucet-nudge">
      <FaucetAction faucet={faucet} asset={asset} row={row} text={text} />
      <FaucetLine faucet={faucet} row={row} />
    </span>
  );
}
