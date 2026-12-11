import { useCallback, useState } from "react";

/** A boolean preference kept in localStorage (UX_SPEC.md section 5: the filter persists). */
export function usePref(
  key: string,
  initial: boolean,
): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(() => {
    const raw = localStorage.getItem(key);
    return raw === null ? initial : raw === "true";
  });
  const set = useCallback(
    (v: boolean) => {
      localStorage.setItem(key, String(v));
      setValue(v);
    },
    [key],
  );
  return [value, set];
}
