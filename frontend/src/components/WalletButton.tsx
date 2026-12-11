import { useEffect, useState } from "react";
import { useDeps } from "../app/deps";
import { useWallet } from "../app/wallet";
import { shortAddress } from "../lib/format";
import type { WalletAdapter } from "../lib/wallet/types";
import { ErrorMessage } from "./ErrorMessage";
import { Modal } from "./Modal";

export function WalletButton() {
  const { listWallets, env } = useDeps();
  const { wallet, connect, disconnect, connecting, error } = useWallet();
  const [open, setOpen] = useState(false);
  const [adapters, setAdapters] = useState<WalletAdapter[] | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void listWallets().then((list) => {
      if (live) setAdapters(list);
    });
    return () => {
      live = false;
    };
  }, [open, listWallets]);

  if (wallet) {
    return (
      <button
        type="button"
        className="secondary"
        onClick={disconnect}
        title="Disconnect"
      >
        {wallet.name} · {shortAddress(wallet.address)}
      </button>
    );
  }

  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Connect wallet
      </button>
      {open && (
        <Modal title="Connect a wallet" onClose={close}>
          {adapters === null ? (
            <p className="muted">Looking for wallets…</p>
          ) : adapters.length === 0 ? (
            <p className="muted">
              No wallet found. Install Eternl, Lace or Vespr and switch it to{" "}
              {env.network}.
            </p>
          ) : (
            <ul className="wallet-list">
              {adapters.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={connecting}
                    onClick={() => {
                      void connect(a).then((ok) => {
                        if (ok) close();
                      });
                    }}
                  >
                    {a.name}
                    {a.kind === "demo" ? " (demo)" : ""}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error !== null && <ErrorMessage error={error} />}
          <div className="actions">
            <button type="button" className="secondary" onClick={close}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
