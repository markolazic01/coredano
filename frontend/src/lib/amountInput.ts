// The amount field's rules (the approved Lend design): digits with thousands separators, at most
// 6 decimals (fewer if the token has fewer), a minimum, at most the wallet balance. The field
// keeps a plain decimal string ("1250.5"), which parseUnits reads; it shows it grouped.
import { formatUnits, parseUnits } from "./format";

export const MAX_DECIMALS = 6;

/** What a person typed or pasted to a plain decimal string: separators and stray characters
 *  dropped, one point, the fraction cut to `decimals` (max 6), no leading zeros. */
export function cleanAmount(raw: string, decimals: number): string {
  const places = Math.min(decimals, MAX_DECIMALS);
  const kept = raw.replace(/[^\d.]/g, "");
  const point = kept.indexOf(".");
  let whole = point < 0 ? kept : kept.slice(0, point);
  const frac =
    point < 0
      ? null
      : kept
          .slice(point + 1)
          .replace(/\./g, "")
          .slice(0, places);
  whole = whole.replace(/^0+(?=\d)/, "");
  if (frac === null || places === 0) return whole;
  return `${whole === "" ? "0" : whole}.${frac}`;
}

/** "1250.5" to "1,250.5" (display only). */
export function groupAmount(text: string): string {
  const [whole = "", frac] = text.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

/** A digit or the decimal point (a plain comparison: no regex on typed input). */
const isSignificant = (ch: string): boolean =>
  ch === "." || (ch >= "0" && ch <= "9");

/** Where the caret goes in `shown` so that `significant` digits or points sit before it. */
export function caretAfter(shown: string, significant: number): number {
  if (significant <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < shown.length; i++) {
    if (isSignificant(shown.charAt(i))) seen++;
    if (seen === significant) return i + 1;
  }
  return shown.length;
}

/** How many digits or points come before `caret` in `raw`. */
export const significantBefore = (raw: string, caret: number): number =>
  raw.slice(0, caret).replace(/[^\d.]/g, "").length;

export type AmountProblem =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "below-min"; min: bigint }
  | { kind: "above-max"; max: bigint };

/** Null when the amount is fine; otherwise why not. */
export function amountProblem({
  text,
  decimals,
  min,
  max,
}: {
  text: string;
  decimals: number;
  min?: bigint | undefined;
  /** the wallet balance; null or undefined when unknown (no wallet yet) */
  max?: bigint | null | undefined;
}): AmountProblem | null {
  if (text.trim() === "") return { kind: "empty" };
  const v = parseUnits(text, decimals);
  if (v === null) return { kind: "invalid" };
  if (min !== undefined && v < min) return { kind: "below-min", min };
  if (max !== undefined && max !== null && v > max)
    return { kind: "above-max", max };
  return null;
}

const tok = (n: bigint, decimals: number, ticker: string) =>
  `${formatUnits(n, decimals, MAX_DECIMALS)} ${ticker}`;

/** The one-line inline error: "Minimum is 10 tUSDC". */
export function amountMessage(
  p: AmountProblem,
  decimals: number,
  ticker: string,
): string {
  switch (p.kind) {
    case "empty":
      return "Enter an amount";
    case "invalid":
      return "Enter a number, like 500";
    case "below-min":
      return `Minimum is ${tok(p.min, decimals, ticker)}`;
    case "above-max":
      return `More than your wallet (${tok(p.max, decimals, ticker)})`;
  }
}

/** The disabled primary button's label: the reason, short ("Not enough tUSDC"). */
export function amountBlockedLabel(
  p: AmountProblem,
  decimals: number,
  ticker: string,
): string {
  switch (p.kind) {
    case "empty":
      return "Enter an amount";
    case "invalid":
      return "Enter a number";
    case "below-min":
      return `Enter at least ${tok(p.min, decimals, ticker)}`;
    case "above-max":
      return `Not enough ${ticker}`;
  }
}
