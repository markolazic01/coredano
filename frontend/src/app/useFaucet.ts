import { useCallback, useState } from "react";
import type { FaucetAsset, FaucetStatus } from "../lib/api/schemas";
import {
  faucetRow,
  faucetShown,
  type FaucetLocal,
  type FaucetRow,
} from "../lib/faucet";
import { useApi } from "./useApi";
import { useDeps } from "./deps";
import { useNow } from "./useNow";
import { useWallet } from "./wallet";

/** Funds show up in the wallet about this long after the faucet's transaction is indexed. */
export const RECHECK_AFTER_MS = 20_000;

export interface Faucet {
  /** Offer test funds at all (a wallet, and a faucet or an external link on this network). */
  shown: boolean;
  status: FaucetStatus | null;
  row: (asset: FaucetAsset) => FaucetRow;
  claim: (asset: FaucetAsset) => void;
  /** tADA on preview / preprod: copy the address, open the official faucet. */
  openExternal: (url: string) => void;
  copied: boolean;
  address: string | null;
}

const IDLE: FaucetLocal = { kind: "idle" };

/** Test funds for the connected wallet (logic only; FaucetSheet and FaucetNudge draw it). */
export function useFaucet(): Faucet {
  const { api } = useDeps();
  const { wallet, recheck } = useWallet();
  const now = useNow(30_000);
  const address = wallet?.address ?? null;
  const [round, setRound] = useState(0);
  const loaded = useApi(
    (a) => a.faucetStatus(address ?? undefined),
    address === null ? null : `faucet:${address}:${String(round)}`,
    { pollMs: 60_000 },
  );
  // A reload after a claim keeps showing the last status, so an open sheet does not blink.
  const fresh = loaded.state === "ready" ? loaded.data : null;
  const [kept, setKept] = useState<{
    address: string;
    data: FaucetStatus;
  } | null>(null);
  if (fresh !== null && address !== null && kept?.data !== fresh) {
    setKept({ address, data: fresh });
  }
  const status = fresh ?? (kept?.address === address ? kept.data : null);
  const [local, setLocal] = useState<Record<FaucetAsset, FaucetLocal>>({
    usdc: IDLE,
    ada: IDLE,
  });
  const [copied, setCopied] = useState(false);

  const claim = useCallback(
    (asset: FaucetAsset) => {
      if (address === null) return;
      setLocal((l) => ({ ...l, [asset]: { kind: "sending" } }));
      api.faucet(address, asset).then(
        (r) => {
          setLocal((l) => ({
            ...l,
            [asset]: { kind: "sent", txHash: r.txHash, amount: r.amount },
          }));
          setTimeout(recheck, RECHECK_AFTER_MS);
        },
        (error: unknown) => {
          setLocal((l) => ({ ...l, [asset]: { kind: "error", error } }));
          // A 429 means another tab or device claimed: the status says until when.
          setRound((r) => r + 1);
        },
      );
    },
    [api, address, recheck],
  );

  const openExternal = useCallback(
    (url: string) => {
      if (address === null) return;
      // Open first, inside the click: a popup blocker allows only that.
      window.open(url, "_blank", "noopener,noreferrer");
      void navigator.clipboard.writeText(address).then(
        () => {
          setCopied(true);
        },
        () => undefined,
      );
    },
    [address],
  );

  return {
    shown: address !== null && faucetShown(status),
    status,
    row: (asset) =>
      status === null
        ? { kind: "unavailable" }
        : faucetRow(status, asset, local[asset], now),
    claim,
    openExternal,
    copied,
    address,
  };
}
