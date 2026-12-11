import { useEffect, useState } from "react";
import type { ApiClient } from "../lib/api/client";
import { useDeps } from "./deps";
import { useRefreshKey } from "./refresh";

export type Loadable<T> =
  | { state: "loading" }
  | { state: "error"; error: unknown }
  | { state: "ready"; data: T };

interface Result<T> {
  key: string;
  base: string;
  value: Loadable<T>;
}

/**
 * Loads `fetch(api)` and reloads when `key` or the app's refresh key changes
 * (a confirmed transaction bumps it). Pass `null` as key to skip loading.
 */
export function useApi<T>(
  fetch: (api: ApiClient) => Promise<T>,
  key: string | null,
): Loadable<T> {
  const { api } = useDeps();
  const refresh = useRefreshKey();
  const [result, setResult] = useState<Result<T> | null>(null);
  const fullKey = key === null ? null : `${key}#${String(refresh)}`;

  useEffect(() => {
    if (key === null || fullKey === null) return;
    let live = true;
    const settle = (value: Loadable<T>) => {
      if (live) setResult({ key: fullKey, base: key, value });
    };
    fetch(api).then(
      (data) => {
        settle({ state: "ready", data });
      },
      (error: unknown) => {
        settle({ state: "error", error });
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fetch` is a new closure each render; `key` names what it loads
  }, [api, fullKey, key]);

  if (result?.key === fullKey) return result.value;
  // While a refresh of the same query loads, keep its last data so tables don't flicker.
  if (result?.base === key && result.value.state === "ready")
    return result.value;
  return { state: "loading" };
}
