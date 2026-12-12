import { useEffect, useRef, useState } from "react";

export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Cubic ease-out, 0..1 to 0..1. */
export const easeOut = (p: number): number => 1 - Math.pow(1 - p, 3);

/** The value `p` (0..1, eased) of the way from `from` to `to`; bigint stays bigint. */
export function between<T extends number | bigint>(
  from: T,
  to: T,
  p: number,
): T {
  if (typeof from === "bigint" && typeof to === "bigint") {
    const k = BigInt(Math.round(p * 10_000));
    return (from + ((to - from) * k) / 10_000n) as T;
  }
  return ((from as number) + ((to as number) - (from as number)) * p) as T;
}

/**
 * A number that counts to its new value (ease-out, 600ms by default) whenever it changes:
 * the summary updating in place, a confirmed amount arriving. The final value is what a screen
 * reader hears (the moving digits are hidden from it); reduced motion shows it at once.
 */
export function CountUp<T extends number | bigint>({
  value,
  format,
  from,
  duration = 600,
  className = "num",
}: {
  value: T;
  format: (v: T) => string;
  /** count from this on mount (default: show `value` at once, count only on change) */
  from?: T;
  duration?: number;
  className?: string;
}) {
  const [shown, setShown] = useState<T>(from ?? value);
  const shownRef = useRef<T>(from ?? value);
  const still = prefersReducedMotion() || duration <= 0;
  useEffect(() => {
    const start = shownRef.current;
    if (start === value) return;
    if (still) {
      shownRef.current = value;
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / duration);
      const v = p >= 1 ? value : between(start, value, easeOut(p));
      shownRef.current = v;
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [value, duration, still]);
  return (
    <span className={className}>
      <span aria-hidden="true">{format(still ? value : shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
