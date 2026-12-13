import { ApiError } from "./api/client";
import { formatDate } from "./format";
import { WalletError } from "./wallet/types";

/** INTERFACES.md 3.5: the SDK's error codes. */
export const YIELDLOAN_CODES = [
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
] as const;

export type YieldLoanCode = (typeof YIELDLOAN_CODES)[number];

/** The SDK's `YieldLoanError`, recognised by shape: the SDK is loaded lazily and may be another copy. */
export interface YieldLoanErrorLike {
  name: "YieldLoanError";
  code: YieldLoanCode;
  retryAt: number | null;
  message: string;
}

export function isYieldLoanError(e: unknown): e is YieldLoanErrorLike {
  if (typeof e !== "object" || e === null) return false;
  const r = e as Record<string, unknown>;
  return (
    r.name === "YieldLoanError" &&
    typeof r.code === "string" &&
    (YIELDLOAN_CODES as readonly string[]).includes(r.code)
  );
}

/** INTERFACES.md 3.5, UI copy. The SDK's message fills the {detail} parts. */
export function yieldLoanCopy(e: YieldLoanErrorLike): string {
  const at = e.retryAt === null ? null : formatDate(e.retryAt);
  switch (e.code) {
    case "paused":
      return "New loans are paused. Existing loans are not affected.";
    case "not-deployed":
      return "The protocol is not deployed on this network.";
    case "bad-terms":
      return `These terms are outside the allowed range: ${e.message}`;
    case "gone":
      return "This offer was taken by someone else, or the position closed. Refresh.";
    case "wrong-state":
      return "This position changed; this action is not possible now. Refresh.";
    case "not-holder":
      return "You need the lender or borrower token for this.";
    case "expired":
      return "This offer expired.";
    case "too-early":
      return at === null
        ? "Too early for this."
        : `Too early: possible on ${at}.`;
    case "too-late":
      return "Repayment closed; the lender may claim.";
    case "price-stale":
      return "The price is being updated. Try again in a minute.";
    case "price-out-of-bounds":
      return "The published price is outside the safe range; new loans are on hold.";
    case "notice-given":
      return "Notice was already given.";
    case "not-renewable":
      return "Only renewable loans take notice.";
    case "insufficient-funds":
      return /^not enough/i.test(e.message)
        ? e.message
        : "Your wallet doesn't hold enough for this, including about 2 ADA of network costs.";
    case "no-collateral-utxo":
      return "Add a small ADA-only UTxO (5 ADA) to your wallet.";
    case "chain":
      return "The chain did not answer. Try again.";
  }
}

export interface FriendlyError {
  message: string;
  detail: string;
}

function detailOf(e: unknown): string {
  if (e instanceof Error) {
    const cause =
      e instanceof WalletError && e.detail !== undefined
        ? `\n${JSON.stringify(e.detail)}`
        : "";
    return `${e.name}: ${e.message}${cause}`;
  }
  return typeof e === "string" ? e : JSON.stringify(e);
}

const textOf = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === "string" ? e : "";

/** ERR-1: builder and SDK errors a retry cannot fix, as plain sentences (SDK wording first, then the ledger's). */
const KNOWN: [RegExp, string][] = [
  [
    /stake key/i,
    "Lending needs a wallet address with a stake key: the rewards go there.",
  ],
  [
    /insufficient|not enough|UTxO Balance|ValueNotConserved/i,
    "Your wallet doesn't hold enough for this, including about 2 ADA of network costs.",
  ],
  [
    /OutsideValidityInterval/i,
    "The transaction's time window passed. Try again.",
  ],
];

/** A plain sentence for the screen, and the raw error behind "details" (QUALITY.md). */
export function friendlyError(e: unknown): FriendlyError {
  let message = "Something went wrong. Please try again.";
  if (e instanceof WalletError) message = e.message;
  else if (isYieldLoanError(e)) message = yieldLoanCopy(e);
  else if (e instanceof ApiError && e.code === "submit_rejected") {
    // ERR-1: the relay passes the ledger's own text; say it plainly, keep the text in details.
    message =
      KNOWN.find(([re]) => re.test(e.message))?.[1] ??
      "Cardano refused this transaction; nothing changed. Try again.";
  } else if (e instanceof ApiError) {
    message =
      e.code === "network"
        ? "Can't reach the YieldLoan server. Check your connection."
        : e.code === "timeout"
          ? "The YieldLoan server is not answering. Try again in a moment."
          : e.code === "bad-response"
            ? "The server sent something unexpected."
            : e.message;
  } else {
    const known = KNOWN.find(([re]) => re.test(textOf(e)));
    if (known) message = known[1];
  }
  return { message, detail: detailOf(e) };
}

export const userMessage = (e: unknown): string => friendlyError(e).message;

/** How a failed sign-and-send ended. */
export type FailureKind =
  /** the user said no in the wallet: nothing was sent */
  | "declined"
  /** the offer or loan input is gone: someone else got there first (FORM-1, LOAN-2) */
  | "taken"
  /** the submit relay could not reach the chain: the tx may still land (TX-4) */
  | "unknown"
  | "error";

/** POST /api/submit answered 502 submit_failed: the transaction may still land (TX-4). */
export class SubmitOutcomeUnknown extends Error {
  constructor(
    /** computed locally from the signed CBOR; null if it did not parse */
    readonly txHash: string | null,
    override readonly cause: unknown,
    readonly built: {
      positionId: string;
      validTo: number | null;
    } | null = null,
  ) {
    super("We couldn't tell whether the transaction was sent.");
    this.name = "SubmitOutcomeUnknown";
  }
}

const GONE =
  /BadInputs|missing input|UTxO not found|offer utxo|not found on chain|already spent|position not found/i;

export function classifyFailure(e: unknown): FailureKind {
  if (e instanceof WalletError && e.code === "sign-declined") return "declined";
  if (e instanceof SubmitOutcomeUnknown) return "unknown";
  if (isYieldLoanError(e)) return e.code === "gone" ? "taken" : "error";
  if (GONE.test(textOf(e))) return "taken";
  return "error";
}
