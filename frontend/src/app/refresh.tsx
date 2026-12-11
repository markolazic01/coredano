import { createContext, use, useMemo, useState, type ReactNode } from "react";

const RefreshContext = createContext<{ key: number; bump: () => void }>({
  key: 0,
  bump: () => undefined,
});

/** One counter the whole app reloads on, bumped after a transaction confirms. */
export function RefreshProvider({ children }: { children: ReactNode }) {
  const [key, setKey] = useState(0);
  const value = useMemo(
    () => ({
      key,
      bump: () => {
        setKey((k) => k + 1);
      },
    }),
    [key],
  );
  return <RefreshContext value={value}>{children}</RefreshContext>;
}

export const useRefreshKey = (): number => use(RefreshContext).key;
export const useRefresh = (): (() => void) => use(RefreshContext).bump;
