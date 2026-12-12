import { useCallback, useEffect, useState } from "react";
import type { ApiClient } from "../lib/api/client";
import { useDeps } from "./deps";
import { useRefreshKey } from "./refresh";

export type Loadable<T> =
  | { state: "loading" }
  | { state: "error"; error: unknown; retry: () => void }
  | { state: "ready"; data: T };

interface Result<T> {
  key: string;
  base: string;
  value: { ok: true; data: T } | { ok: false; error: unknown };
}

/** Refetch on an interval and when the window regains focus (UX_SPEC.md section 5, Liveness). */
export function usePulse(pollMs: number | undefined): number {
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (pollMs === undefined) return;
    const bump = () => {
      setPulse((p) => p + 1);
    };
    const id = setInterval(bump, pollMs);
    window.addEventListener("focus", bump);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", bump);
    };
  }, [pollMs]);
  return pulse;
}

/**
 * Loads `fetch(api)` and reloads when `key`, the app's refresh key (a confirmed
 * transaction), a retry or the poll pulse changes. Pass `null` as key to skip.
 * A background reload keeps showing the last data, even if it fails: the
 * health banner says when data is stale (DATA-1, DATA-2).
 */
export function useApi<T>(
  fetch: (api: ApiClient) => Promise<T>,
  key: string | null,
  opts: { pollMs?: number; keepStale?: boolean } = {},
): Loadable<T> {
  const { api } = useDeps();
  const refresh = useRefreshKey();
  const pulse = usePulse(opts.pollMs);
  const [tries, setTries] = useState(0);
  const [result, setResult] = useState<Result<T> | null>(null);
  const [lastReady, setLastReady] = useState<{ base: string; data: T } | null>(
    null,
  );
  const fullKey =
    key === null
      ? null
      : `${key}#${String(refresh)}#${String(tries)}#${String(pulse)}`;
  const retry = useCallback(() => {
    setTries((t) => t + 1);
  }, []);

  useEffect(() => {
    if (key === null || fullKey === null) return;
    let live = true;
    fetch(api).then(
      (data) => {
        if (!live) return;
        setResult({ key: fullKey, base: key, value: { ok: true, data } });
        setLastReady({ base: key, data });
      },
      (error: unknown) => {
        if (live)
          setResult({ key: fullKey, base: key, value: { ok: false, error } });
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fetch` is a new closure each render; `key` names what it loads
  }, [api, fullKey, key]);

  const kept =
    opts.keepStale !== false && lastReady?.base === key
      ? lastReady.data
      : undefined;
  if (result?.key === fullKey) {
    if (result.value.ok) return { state: "ready", data: result.value.data };
    if (kept !== undefined) return { state: "ready", data: kept };
    return { state: "error", error: result.value.error, retry };
  }
  if (kept !== undefined) return { state: "ready", data: kept };
  return { state: "loading" };
}
