import { useEffect, useState } from "react";
import type { AdaHistory } from "../lib/adaHistory";
import { useDeps } from "./deps";
import type { Loadable } from "./useApi";

// One load per loader: the wallet card's sparkline and the price sheet share it.
const cache = new WeakMap<() => Promise<AdaHistory>, Promise<AdaHistory>>();

function load(loader: () => Promise<AdaHistory>): Promise<AdaHistory> {
  let p = cache.get(loader);
  if (!p) {
    p = loader();
    cache.set(loader, p);
    // A failed load is not cached, so Retry fetches again.
    p.catch(() => {
      cache.delete(loader);
    });
  }
  return p;
}

/** The ADA close history (static asset), loaded once; `enabled: false` skips it. */
export function useAdaHistory(enabled = true): Loadable<AdaHistory> {
  const { adaHistory } = useDeps();
  const [attempt, setAttempt] = useState(0);
  const [value, setValue] = useState<Loadable<AdaHistory>>({
    state: "loading",
  });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    load(adaHistory).then(
      (data) => {
        if (live) setValue({ state: "ready", data });
      },
      (error: unknown) => {
        if (live)
          setValue({
            state: "error",
            error,
            retry: () => {
              setValue({ state: "loading" });
              setAttempt((a) => a + 1);
            },
          });
      },
    );
    return () => {
      live = false;
    };
  }, [adaHistory, enabled, attempt]);
  return value;
}
