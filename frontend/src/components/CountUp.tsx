import { useEffect, useRef, useState } from "react";

export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

/** A summary figure that eases to its new value (220ms); reduced motion shows it at once. */
export function useTween(value: number | null, ms = 220): number | null {
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (
      value === null ||
      from === null ||
      from === value ||
      prefersReducedMotion() ||
      typeof requestAnimationFrame !== "function"
    ) {
      setShown(value);
      return;
    }
    // Timed from the first frame's own clock (a test DOM's frame clock is not performance.now).
    let t0: number | null = null;
    let raf = 0;
    const step = (t: number) => {
      t0 ??= t;
      const p = Math.min(1, Math.max(0, (t - t0) / ms));
      setShown(p >= 1 ? value : between(from, value, easeOut(p)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [value, ms]);
  return shown;
}

/** A number that counts to its new value (600ms ease-out); screen readers hear only the final value. */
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
