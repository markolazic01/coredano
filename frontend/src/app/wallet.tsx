import {
  createContext,
  use,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ConnectedWallet, WalletAdapter } from "../lib/wallet/types";

interface WalletState {
  wallet: ConnectedWallet | null;
  connecting: boolean;
  error: unknown;
  /** resolves true once connected; a failure lands in `error` */
  connect: (adapter: WalletAdapter) => Promise<boolean>;
  disconnect: () => void;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({
  children,
  initial = null,
}: {
  children: ReactNode;
  initial?: ConnectedWallet | null;
}) {
  const [wallet, setWallet] = useState<ConnectedWallet | null>(initial);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const connect = useCallback(async (adapter: WalletAdapter) => {
    setConnecting(true);
    setError(null);
    try {
      setWallet(await adapter.connect());
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setConnecting(false);
    }
  }, []);

  const value = useMemo<WalletState>(
    () => ({
      wallet,
      connecting,
      error,
      connect,
      disconnect: () => {
        setWallet(null);
      },
    }),
    [wallet, connecting, error, connect],
  );
  return <WalletContext value={value}>{children}</WalletContext>;
}

export function useWallet(): WalletState {
  const state = use(WalletContext);
  if (!state) throw new Error("useWallet outside WalletProvider");
  return state;
}
