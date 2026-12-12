// Why the SDK refuses: INTERFACES.md section 3.5. Each code maps to one line of
// UI copy (spec/v1.md section 10); `detail` fills the copy's placeholder.

/** A datum, redeemer or address that does not decode. */
export class DataError extends Error {}

export type ErrorCode =
  | "paused"
  | "not-deployed"
  | "bad-terms"
  | "gone"
  | "wrong-state"
  | "not-holder"
  | "expired"
  | "too-early"
  | "too-late"
  | "price-stale"
  | "price-out-of-bounds"
  | "notice-given"
  | "not-renewable"
  | "insufficient-funds"
  | "no-collateral-utxo"
  | "chain";

export const ERROR_CODES: readonly ErrorCode[] = [
  "paused",
  "not-deployed",
  "bad-terms",
  "gone",
  "wrong-state",
  "not-holder",
  "expired",
  "too-early",
  "too-late",
  "price-stale",
  "price-out-of-bounds",
  "notice-given",
  "not-renewable",
  "insufficient-funds",
  "no-collateral-utxo",
  "chain",
];

/** A transaction the SDK refuses to build, with a code the UI maps to copy. */
export class YieldLoanError extends Error {
  readonly code: ErrorCode;
  /** For `too-early` and `price-stale`: when to try again (POSIX ms). */
  readonly retryAt: number | null;
  /** The placeholder of the UI copy (a phase, an asset, a date...). */
  readonly detail: string | null;

  constructor(
    code: ErrorCode,
    message: string,
    options: { retryAt?: number | null; detail?: string | null; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "YieldLoanError";
    this.code = code;
    this.retryAt = options.retryAt ?? null;
    this.detail = options.detail ?? null;
  }
}

const date = (ms: number | null): string => (ms === null ? "later" : new Date(ms).toISOString());

/**
 * The UI copy of an error (INTERFACES.md section 3.5). The frontend may format dates itself; this
 * is the plain-text fallback, and what the backend puts in `{ error: { message } }`.
 */
export function errorCopy(error: YieldLoanError): string {
  const detail = error.detail ?? "";
  switch (error.code) {
    case "paused":
      return "New loans are paused. Existing loans are not affected.";
    case "not-deployed":
      return "The protocol is not deployed on this network.";
    case "bad-terms":
      return `These terms are outside the allowed range: ${detail}.`;
    case "gone":
      return detail === "closed"
        ? "This position is closed."
        : "This offer was taken by someone else. Refresh.";
    case "wrong-state":
      return `This position is ${detail}; this action is not possible.`;
    case "not-holder":
      return `You need the ${detail} token for this.`;
    case "expired":
      return "This offer expired.";
    case "too-early":
      return detail === "claim"
        ? `You can claim on ${date(error.retryAt)}.`
        : `Repayment opens on ${date(error.retryAt)}.`;
    case "too-late":
      return detail === "payouts"
        ? "Payouts cannot change once the repay window is open."
        : "Repayment closed; the lender may claim.";
    case "price-stale":
      return "The price is being updated. Try again in a minute.";
    case "price-out-of-bounds":
      return "The published price is outside the safe range; new loans are on hold.";
    case "notice-given":
      return `Notice was already given; due ${detail}.`;
    case "not-renewable":
      return "Only renewable loans take notice.";
    case "insufficient-funds":
      return `Not enough ${detail}.`;
    case "no-collateral-utxo":
      return "Add a small ADA-only UTxO (5 ADA) to your wallet.";
    case "chain":
      return "The chain did not answer. Try again.";
  }
}
