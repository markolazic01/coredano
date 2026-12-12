// Test funds, drawn from useFaucet: the header chip and its popover, the same sheet from the
// wallet menu (phones), and the inline nudges. The approved frame "Test funds · chip, sheet,
// nudges"; all logic stays in useFaucet and lib/faucet.ts.
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useDeps } from "../app/deps";
import { useFaucet, type Faucet } from "../app/useFaucet";
import { useNow } from "../app/useNow";
import type { FaucetAsset } from "../lib/api/schemas";
import { networkLabel } from "../lib/env";
import { friendlyError } from "../lib/errors";
import type { FaucetRow } from "../lib/faucet";
import { waitLabel } from "../lib/faucet";
import { formatWhole } from "../lib/format";
import { Sheet } from "./Sheet";
import { explorerUrl } from "./TxSheet";

const label = (asset: FaucetAsset, ticker: string) =>
  asset === "usdc" ? ticker : "tADA";
const decimalsOf = (f: Faucet, asset: FaucetAsset) =>
  asset === "usdc" ? (f.status?.usdc.decimals ?? 6) : 6;
const SUB = "Free tokens for testing. No real value.";

/** The drop: 18px in the chip, 16px in a nudge. */
function Drop({ size }: { size: 16 | 18 }) {
  return (
    <svg
      className="faucet-drop"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <path d="M16 4c5 6 8 10.5 8 14a8 8 0 0 1-16 0c0-3.5 3-8 8-14z" />
      <path d="M12 19c1.3-1.6 2.6-1.6 4-.6s2.7 1 4-.6" />
    </svg>
  );
}

/** The header chip: only where test funds exist; opens the popover under the header. */
/**
 * The header's network chip. Off mainnet, with a wallet and a faucet, it is also the way to
 * test funds (drop icon + network name); otherwise it only names the network (owner, 13 Dec:
 * one quiet item instead of a network chip and a test funds chip).
 */
export function FaucetChip() {
  const faucet = useFaucet();
  const { env } = useDeps();
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const label = networkLabel(env.network);
  if (!faucet.shown) {
    return (
      <span
        className="net-chip net-chip--quiet"
        title="The network YieldLoan runs on"
      >
        {label}
      </span>
    );
  }
  return (
    <>
      <button
        ref={chip}
        type="button"
        className="faucet-chip"
        aria-label={`Test funds on ${label}`}
        title={`${label} · get test funds`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        <Drop size={16} />
        {label}
      </button>
      {open && (
        <FaucetPopover
          faucet={faucet}
          chip={chip}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The same rows from the wallet menu, for phones (the header chip is hidden there). */
export function FaucetMenuItem() {
  const faucet = useFaucet();
  const [open, setOpen] = useState(false);
  if (!faucet.shown) return null;
  return (
    <>
      <button
        type="button"
        className="wallet-menu-item faucet-menu-item"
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

/** A sheet over a scrim (phones, from the wallet menu). */
export function FaucetSheet({
  faucet,
  onClose,
}: {
  faucet: Faucet;
  onClose: () => void;
}) {
  return (
    <Sheet title="Test funds" onClose={onClose} variant="dialog" subtitle={SUB}>
      <FaucetRows faucet={faucet} />
    </Sheet>
  );
}

/**
 * The popover under the header, right-aligned with the wallet, no scrim. Esc, a click outside
 * or the chip close it; Esc returns focus to the chip.
 */
function FaucetPopover({
  faucet,
  chip,
  onClose,
}: {
  faucet: Faucet;
  chip: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const { env } = useDeps();
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
      chip.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || chip.current?.contains(t)) return;
      close.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [chip]);
  return (
    <div
      ref={ref}
      className="faucet-pop"
      role="dialog"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-s`}
      tabIndex={-1}
    >
      <div className="faucet-pop-head">
        <h2 id={`${id}-t`}>Test funds</h2>
        <span className="net-chip">{networkLabel(env.network)}</span>
      </div>
      <p id={`${id}-s`} className="faucet-sub">
        {SUB}
      </p>
      <FaucetRows faucet={faucet} />
    </div>
  );
}

/** Two rows, tUSDC and tADA, each with its one action and a one-line state. */
function FaucetRows({ faucet }: { faucet: Faucet }) {
  return (
    <ul className="faucet-rows">
      {(["usdc", "ada"] as const).map((asset) => (
        <FaucetRowView key={asset} faucet={faucet} asset={asset} />
      ))}
    </ul>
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
  const external = row.kind === "external";
  return (
    <li
      className={`faucet-row faucet-row--${asset}${external ? " faucet-row--external" : ""}`}
      data-tile={asset === "usdc" ? "USDC" : "ADA"}
    >
      <span className="faucet-asset">
        <span className="faucet-name">{ticker}</span>
        <span className="faucet-amount num">
          {amount !== null
            ? `${amount} per request`
            : "From the Cardano faucet"}
        </span>
        {!external && <FaucetLine faucet={faucet} row={row} />}
      </span>
      <FaucetAction faucet={faucet} asset={asset} row={row} place="sheet" />
      {external && faucet.copied && (
        <span className="faucet-line faucet-line--ok" role="status">
          Address copied ✓
        </span>
      )}
    </li>
  );
}

function FaucetAction({
  faucet,
  asset,
  row,
  place,
}: {
  faucet: Faucet;
  asset: FaucetAsset;
  row: FaucetRow;
  place: "sheet" | "nudge";
}) {
  const sheet = place === "sheet";
  const cls = sheet ? "faucet-btn" : "faucet-nudge-btn";
  const ticker = label(asset, faucet.status?.usdc.ticker ?? "tUSDC");
  switch (row.kind) {
    case "get":
    case "error":
    case "sending": {
      const text = sheet
        ? row.kind === "error"
          ? "Retry"
          : "Get"
        : `Get ${formatWhole(row.amount, decimalsOf(faucet, asset))} test ${ticker}`;
      return (
        <button
          type="button"
          className={cls}
          disabled={row.kind === "sending"}
          onClick={() => {
            faucet.claim(asset);
          }}
        >
          {!sheet && <Drop size={16} />}
          {text}
        </button>
      );
    }
    case "external":
      return (
        <button
          type="button"
          className={sheet ? "faucet-btn faucet-btn--wide" : cls}
          title="Copies your address and opens the Cardano testnet faucet"
          onClick={() => {
            faucet.openExternal(row.url);
          }}
        >
          {!sheet && <Drop size={16} />}
          {sheet ? "Copy address & open faucet ↗" : "Get test ADA ↗"}
        </button>
      );
    case "sent":
    case "cooling":
      // The sheet keeps the button, disabled, so the row does not jump; a nudge has done its job.
      return sheet ? (
        <button type="button" className={cls} disabled>
          Get
        </button>
      ) : null;
    case "unavailable":
      return null;
  }
}

/** The one-line state under a row: sending, sent, cooling down, an error. */
function FaucetLine({ faucet, row }: { faucet: Faucet; row: FaucetRow }) {
  const { env } = useDeps();
  const now = useNow(30_000);
  switch (row.kind) {
    case "sending":
      return (
        <span className="faucet-line" role="status">
          <span className="faucet-spin" aria-hidden="true" />
          Sending to your wallet…
        </span>
      );
    case "sent": {
      const url = explorerUrl(env.network, row.txHash);
      return (
        <span className="faucet-line faucet-line--ok" role="status">
          Sent ✓
          {url && (
            <>
              {" · "}
              <a href={url} target="_blank" rel="noreferrer">
                View tx ↗
              </a>
            </>
          )}
        </span>
      );
    }
    case "cooling":
      return (
        <span className="faucet-line">
          Cooling down · {waitLabel(row.until - now)}
        </span>
      );
    case "error":
      return (
        <span className="faucet-line faucet-line--err" role="alert">
          {friendlyError(row.error).message}
        </span>
      );
    case "unavailable":
      return (
        <span className="faucet-line">
          {faucet.status?.enabled === false ? "Not set up" : "Empty for now"}
        </span>
      );
    case "get":
    case "external":
      return null;
  }
}

/**
 * An inline soft pill where funds are missing (Lend: not enough tUSDC; Borrow: not enough ADA
 * for the collateral). Renders nothing where there is no faucet.
 */
export function FaucetNudge({ asset }: { asset: FaucetAsset }) {
  const faucet = useFaucet();
  if (!faucet.shown) return null;
  const row = faucet.row(asset);
  if (row.kind === "unavailable") return null;
  return (
    <span className="faucet-nudge">
      <FaucetAction faucet={faucet} asset={asset} row={row} place="nudge" />
      <FaucetLine faucet={faucet} row={row} />
    </span>
  );
}
