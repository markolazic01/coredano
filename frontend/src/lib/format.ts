// Formatting at the edge: amounts stay bigint base units everywhere else.

const LOVELACE = 1_000_000n;

function groupDigits(n: bigint): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Base units to a decimal string with at most `maxFraction` digits, trimmed. */
export function formatUnits(
  amount: bigint,
  decimals: number,
  maxFraction = 2,
): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const shown = Math.min(maxFraction, decimals);
  const step = 10n ** BigInt(decimals - shown);
  const rounded = (abs + step / 2n) / step; // round half up at the last shown digit
  const whole = rounded / 10n ** BigInt(shown);
  const frac = (rounded % 10n ** BigInt(shown))
    .toString()
    .padStart(shown, "0")
    .replace(/0+$/, "");
  return `${negative ? "-" : ""}${groupDigits(whole)}${frac ? `.${frac}` : ""}`;
}

export function formatAda(lovelace: bigint, maxFraction = 2): string {
  return `${formatUnits(lovelace, 6, maxFraction)} ADA`;
}

export function formatToken(
  amount: bigint,
  decimals: number,
  ticker: string,
): string {
  return `${formatUnits(amount, decimals)} ${ticker}`;
}

export function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A dash when the backend has no value yet (no price or staking yield). */
export function formatPct(value: number | null, digits = 2): string {
  return value === null ? "—" : `${value.toFixed(digits)}%`;
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "30 days", "5 minutes", "2 hours": the plainest unit that divides the term. */
export function formatTerm(ms: number): string {
  const units: [number, string][] = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"],
  ];
  for (const [size, name] of units) {
    if (ms >= size && ms % size === 0) {
      const n = ms / size;
      return `${String(n)} ${name}${n === 1 ? "" : "s"}`;
    }
  }
  return `${String(Math.round(ms / 1000))} seconds`;
}

export function shortAddress(address: string): string {
  return address.length <= 20
    ? address
    : `${address.slice(0, 12)}…${address.slice(-6)}`;
}

export function adaToLovelace(ada: number): bigint {
  return BigInt(Math.round(ada * 1_000_000));
}

export function lovelaceToAda(lovelace: bigint): number {
  return Number(lovelace) / Number(LOVELACE);
}

/** Token units typed by a person ("12.5") to base units; null unless a positive amount. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(text.trim());
  if (!m) return null;
  const fracText = m[2] ?? "";
  if (fracText.length > decimals) return null;
  const frac = fracText.padEnd(decimals, "0");
  const value =
    BigInt(m[1] ?? "0") * 10n ** BigInt(decimals) +
    BigInt(frac === "" ? "0" : frac);
  return value > 0n ? value : null;
}
