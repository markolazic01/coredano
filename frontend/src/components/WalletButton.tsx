import { useEffect, useRef, useState } from "react";
import { copyText } from "../app/clipboard";
import { useDeps } from "../app/deps";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { networkLabel } from "../lib/env";
import { formatWhole, shortAddress } from "../lib/format";
import { ErrorMessage } from "./ErrorMessage";
import { FaucetMenuItem } from "./Faucet";
import { Sheet } from "./Sheet";

/** Header wallet control: Connect, or the balances chip with a small menu (WAL-5). */
export function WalletButton() {
  const { machine, wallet, funds, open } = useWallet();
  const config = useConfig();
  const [menu, setMenu] = useState(false);
  if (machine.kind === "restoring") {
    return (
      <button type="button" className="btn btn-secondary wallet-chip" disabled>
        Reconnecting…
      </button>
    );
  }
  if (!wallet) {
    return (
      <button type="button" className="btn btn-primary" onClick={open}>
        Connect wallet
      </button>
    );
  }
  const issue = machine.kind === "connected" ? machine.issue : null;
  const ticker =
    config.state === "ready" ? config.data.principal.ticker : "tUSDC";
  const decimals =
    config.state === "ready" ? config.data.principal.decimals : 6;
  return (
    <div className="wallet-menu-anchor">
      <button
        type="button"
        className="btn btn-secondary wallet-chip"
        aria-haspopup="true"
        aria-expanded={menu}
        onClick={() => {
          setMenu((m) => !m);
        }}
      >
        {/* The visible balances stay part of the name (axe: label-content-name-mismatch). */}
        <span className="sr-only">
          Wallet {wallet.name}
          {issue ? `, needs attention: ${issue}` : ""}:{" "}
        </span>
        <span
          className={`dot${issue ? " dot--warn" : ""}`}
          aria-hidden="true"
        />
        {funds?.state === "ready" ? (
          <>
            <span className="num">
              {formatWhole(funds.data.spendableLovelace, 6)} ADA
            </span>
            <span className="muted wallet-token" aria-hidden="true">
              ·
            </span>
            <span className="num wallet-token">
              {formatWhole(funds.data.principal, decimals)} {ticker}
            </span>
          </>
        ) : (
          <span>{wallet.name}</span>
        )}
      </button>
      {menu && (
        <WalletMenu
          balances={
            funds?.state === "ready"
              ? [
                  ["ADA", formatWhole(funds.data.spendableLovelace, 6)],
                  [ticker, formatWhole(funds.data.principal, decimals)],
                ]
              : null
          }
          close={() => {
            setMenu(false);
          }}
        />
      )}
    </div>
  );
}

function WalletMenu({
  close,
  balances,
}: {
  close: () => void;
  /** the chip drops tUSDC on narrow screens, so the menu repeats both, as label/value rows */
  balances: [string, string][] | null;
}) {
  const { wallet, disconnect } = useWallet();
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    // A click outside closes the menu; the chip and a portalled sheet are not "outside".
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      const anchor = ref.current?.parentElement;
      if (!t || anchor?.contains(t) || t.closest(".sheet-layer")) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [close]);
  if (!wallet) return null;
  return (
    <div className="wallet-menu" ref={ref} role="group" aria-label="Wallet">
      <div className="wallet-menu-head">
        <span className="wallet-menu-name">{wallet.name}</span>
        <span className="mono wallet-menu-addr" title={wallet.address}>
          {shortAddress(wallet.address)}
        </span>
      </div>
      {balances && (
        <dl className="wallet-menu-funds">
          {balances.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <button
        type="button"
        className="wallet-menu-item"
        onClick={() => {
          void copyText(wallet.address).then(setCopied);
        }}
      >
        {copied === null
          ? "Copy address"
          : copied
            ? "Address copied"
            : "Couldn't copy. Select it above."}
      </button>
      <FaucetMenuItem />
      <div className="wallet-menu-sep" role="separator" />
      <button
        type="button"
        className="wallet-menu-item wallet-menu-item--danger"
        onClick={() => {
          disconnect();
          close();
        }}
      >
        Disconnect
      </button>
    </div>
  );
}

/** The picker: every wallet-connection state as its own view (machines.json, Wallet connection). */
export function WalletPicker() {
  const { machine, pickerOpen, close, open, pick } = useWallet();
  const { env } = useDeps();
  if (!pickerOpen) return null;
  return (
    <Sheet title="Connect a wallet" onClose={close} variant="dialog">
      {(() => {
        switch (machine.kind) {
          case "discovering":
            return <p role="status">Looking for wallets…</p>;
          case "none-found":
            return (
              <p>
                {env.network === "devnet"
                  ? "No demo wallets are set up. Run `just demo`, which writes VITE_DEMO_WALLETS, then reload."
                  : `No wallet found. Install Eternl, Lace or Vespr, switch it to ${networkLabel(env.network)}, then reload.`}
              </p>
            );
          case "load-failed":
            return (
              <>
                <p>
                  Wallet support didn't load. This is not about your wallet.
                </p>
                <ErrorMessage error={machine.error} retry={open} />
              </>
            );
          case "listed":
          case "connecting":
          case "connect-error":
            return (
              <>
                <ul className="wallet-list">
                  {machine.adapters.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={machine.kind === "connecting"}
                        onClick={() => {
                          pick(a.id);
                        }}
                      >
                        {a.icon && (
                          <img src={a.icon} alt="" width={20} height={20} />
                        )}
                        {a.name}
                        {a.kind === "demo" ? " (demo)" : ""}
                        {machine.kind === "connecting" && machine.id === a.id
                          ? " · check your wallet"
                          : ""}
                      </button>
                    </li>
                  ))}
                </ul>
                {machine.kind === "connect-error" && (
                  <ErrorMessage error={machine.error} />
                )}
              </>
            );
          case "disconnected":
          case "restoring":
          case "connected":
            return null;
        }
      })()}
    </Sheet>
  );
}
