import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { fundsOf, type Funds } from "../lib/wallet/funds";
import {
  CONNECT_TIMEOUT_MS,
  pickerOpen,
  walletReducer,
  type WalletMachine,
} from "../lib/wallet/machine";
import { WalletError, type ConnectedWallet } from "../lib/wallet/types";
import { useDeps } from "./deps";
import { useRefreshKey } from "./refresh";
import { useConfig, principalUnit } from "./useMarket";
import { usePulse, type Loadable } from "./useApi";

interface WalletState {
  machine: WalletMachine;
  /** the connected wallet, or null */
  wallet: ConnectedWallet | null;
  /** what it can spend; loading until read */
  funds: Loadable<Funds> | null;
  pickerOpen: boolean;
  open: () => void;
  close: () => void;
  pick: (id: string) => void;
  disconnect: () => void;
  /** re-reads the wallet now (after an account switch or unlock) */
  recheck: () => void;
}

const WalletContext = createContext<WalletState | null>(null);
const LAST_WALLET = "yieldloan.wallet";

export function WalletProvider({
  children,
  initial = null,
}: {
  children: ReactNode;
  initial?: ConnectedWallet | null;
}) {
  const { listWallets } = useDeps();
  const [machine, dispatch] = useReducer(
    walletReducer,
    initial,
    (w): WalletMachine =>
      w
        ? { kind: "connected", wallet: w, issue: null }
        : { kind: "disconnected" },
  );
  const attempt = useRef(0);
  const next = () => ++attempt.current;

  const discover = useCallback(() => {
    const a = next();
    dispatch({ type: "open", attempt: a });
    listWallets().then(
      (adapters) => {
        dispatch({ type: "listed", attempt: a, adapters });
      },
      (error: unknown) => {
        dispatch({ type: "list-failed", attempt: a, error });
      },
    );
  }, [listWallets]);

  const pick = useCallback(
    (id: string) => {
      if (machine.kind !== "listed" && machine.kind !== "connect-error") return;
      const adapter = machine.adapters.find((x) => x.id === id);
      if (!adapter) return;
      const a = next();
      dispatch({ type: "pick", attempt: a, id });
      const timer = setTimeout(() => {
        dispatch({
          type: "connect-failed",
          attempt: a,
          error: new WalletError(
            "timeout",
            `${adapter.name} did not answer. Open it and try again.`,
          ),
        });
      }, CONNECT_TIMEOUT_MS);
      adapter.connect().then(
        (wallet) => {
          clearTimeout(timer);
          localStorage.setItem(LAST_WALLET, adapter.id);
          dispatch({ type: "connected", attempt: a, wallet });
        },
        (error: unknown) => {
          clearTimeout(timer);
          dispatch({ type: "connect-failed", attempt: a, error });
        },
      );
    },
    [machine],
  );

  // TX-5: reconnect silently after a reload when the wallet still trusts the site.
  useEffect(() => {
    const id = localStorage.getItem(LAST_WALLET);
    if (initial || id === null) return;
    const a = next();
    dispatch({ type: "restore", attempt: a });
    const fail = () => {
      dispatch({ type: "restore-failed", attempt: a });
    };
    listWallets()
      .then(async (adapters) => {
        const adapter = adapters.find((x) => x.id === id);
        if (!adapter?.isEnabled || !(await adapter.isEnabled())) {
          fail();
          return;
        }
        dispatch({
          type: "connected",
          attempt: a,
          wallet: await adapter.connect(),
        });
      })
      .catch(fail);
  }, [initial, listWallets]);

  const wallet = machine.kind === "connected" ? machine.wallet : null;

  // WAL-1/WAL-2: re-read the account on focus; switching, locking or changing network shows.
  const [checks, setChecks] = useState(0);
  const pulse = usePulse(wallet?.check ? 20_000 : undefined);
  useEffect(() => {
    if (!wallet?.check) return;
    let live = true;
    wallet.check().then(
      (now) => {
        if (!live) return;
        dispatch({
          type: "issue",
          issue: !now.networkOk
            ? "wrong-network"
            : now.address !== wallet.address
              ? "account-changed"
              : null,
        });
      },
      () => {
        if (live) dispatch({ type: "issue", issue: "locked" });
      },
    );
    return () => {
      live = false;
    };
  }, [wallet, pulse, checks]);

  const funds = useFunds(wallet, pulse + checks);

  const value = useMemo<WalletState>(
    () => ({
      machine,
      wallet,
      funds,
      pickerOpen: pickerOpen(machine),
      open: discover,
      close: () => {
        attempt.current++;
        dispatch({ type: "close" });
      },
      pick,
      disconnect: () => {
        localStorage.removeItem(LAST_WALLET);
        dispatch({ type: "disconnect" });
      },
      recheck: () => {
        setChecks((c) => c + 1);
      },
    }),
    [machine, wallet, funds, discover, pick],
  );
  return <WalletContext value={value}>{children}</WalletContext>;
}

/** The wallet's spendable ADA, tUSDC and collateral, re-read after each transaction. */
function useFunds(
  wallet: ConnectedWallet | null,
  tick: number,
): Loadable<Funds> | null {
  const config = useConfig();
  const refresh = useRefreshKey();
  const unit = config.state === "ready" ? principalUnit(config.data) : null;
  const [tries, setTries] = useState(0);
  const [state, setState] = useState<{
    key: string;
    value: { ok: true; funds: Funds } | { ok: false; error: unknown };
  } | null>(null);
  const key =
    wallet && unit
      ? `${wallet.address}#${unit}#${String(refresh)}#${String(tick)}#${String(tries)}`
      : null;
  useEffect(() => {
    if (!wallet || unit === null || key === null) return;
    let live = true;
    wallet.getUtxos().then(
      (utxos) => {
        if (live)
          setState({ key, value: { ok: true, funds: fundsOf(utxos, unit) } });
      },
      (error: unknown) => {
        if (live) setState({ key, value: { ok: false, error } });
      },
    );
    return () => {
      live = false;
    };
  }, [wallet, unit, key]);
  if (!wallet) return null;
  if (!state?.key.startsWith(wallet.address)) return { state: "loading" };
  if (state.value.ok) return { state: "ready", data: state.value.funds };
  return {
    state: "error",
    error: state.value.error,
    retry: () => {
      setTries((t) => t + 1);
    },
  };
}

export function useWallet(): WalletState {
  const state = use(WalletContext);
  if (!state) throw new Error("useWallet outside WalletProvider");
  return state;
}
