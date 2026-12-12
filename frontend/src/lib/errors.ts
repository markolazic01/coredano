import { ApiError } from "./api/client";
import { WalletError } from "./wallet/types";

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

/**
 * ERR-1: builder and SDK errors a retry cannot fix, mapped to plain sentences.
 * The SDK's own wording first, then the ledger's.
 */
const KNOWN: [RegExp, string][] = [
  [
    /stake key/i,
    "Lending needs a wallet address with a stake key: the rewards go there.",
  ],
  [
    /insufficient|not enough|UTxO Balance|ValueNotConserved/i,
    "Your wallet doesn't hold enough for this, including about 2 ADA of network costs.",
  ],
  [/OutsideValidityInterval|expired/i, "This offer has expired."],
];

/** A plain sentence for the screen, and the raw error behind "details" (QUALITY.md). */
export function friendlyError(e: unknown): FriendlyError {
  let message = "Something went wrong. Please try again.";
  if (e instanceof WalletError) message = e.message;
  else if (e instanceof ApiError) {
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

/** How a failed sign-and-send ended (UX_SPEC.md section 7, Tx stepper). */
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
  if (GONE.test(textOf(e))) return "taken";
  return "error";
}
