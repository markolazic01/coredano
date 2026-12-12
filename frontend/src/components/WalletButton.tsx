import { useEffect, useRef, useState } from "react";
import { useDeps } from "../app/deps";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { networkLabel } from "../lib/env";
import { formatWhole, shortAddress } from "../lib/format";
import { ErrorMessage } from "./ErrorMessage";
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
              ? `${formatWhole(funds.data.spendableLovelace, 6)} ADA · ${formatWhole(funds.data.principal, decimals)} ${ticker}`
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
  /** the chip drops tUSDC on narrow screens, so the menu repeats both */
  balances: string | null;
}) {
  const { wallet, disconnect } = useWallet();
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [close]);
  if (!wallet) return null;
  return (
    <div className="wallet-menu" ref={ref} role="group" aria-label="Wallet">
      <p className="small muted">
        {wallet.name} ·{" "}
        <span className="mono">{shortAddress(wallet.address)}</span>
      </p>
      {balances && <p className="num strong">{balances}</p>}
      <button
        type="button"
        className="btn btn-quiet"
        onClick={() => {
          void navigator.clipboard.writeText(wallet.address).then(() => {
            setCopied(true);
          });
        }}
      >
        {copied ? "Address copied" : "Copy address"}
      </button>
      <FaucetButton />
      <button
        type="button"
        className="btn btn-quiet"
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

type FaucetState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "error"; error: unknown };

/** WAL-6: test funds from the backend faucet (devnet and preprod). */
export function FaucetButton() {
  const { api } = useDeps();
  const { wallet, recheck } = useWallet();
  const [state, setState] = useState<FaucetState>({ kind: "idle" });
  if (!wallet) return null;
  if (state.kind === "sent") {
    return (
      <p className="small" role="status">
        Test funds are on the way. They show up in about a minute.
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        className="btn btn-quiet"
        disabled={state.kind === "sending"}
        onClick={() => {
          setState({ kind: "sending" });
          api.faucet(wallet.address).then(
            () => {
              setState({ kind: "sent" });
              setTimeout(recheck, 30_000);
            },
            (error: unknown) => {
              setState({ kind: "error", error });
            },
          );
        }}
      >
        {state.kind === "sending" ? "Sending test funds…" : "Get test funds"}
      </button>
      {state.kind === "error" && <ErrorMessage error={state.error} />}
    </>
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
