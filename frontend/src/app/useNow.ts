import { useEffect, useState } from "react";
import { useDeps } from "./deps";

/** The clock, re-read every `ms`, so phases and countdowns move while the page is open (LOAN-1). */
export function useNow(ms = 1_000): number {
  const { now } = useDeps();
  const [t, setT] = useState(now);
  useEffect(() => {
    const id = setInterval(() => {
      setT(now());
    }, ms);
    return () => {
      clearInterval(id);
    };
  }, [now, ms]);
  return t;
}
