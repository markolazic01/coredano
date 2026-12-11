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

/** A plain sentence for the screen, and the raw error behind "details" (QUALITY.md). */
export function friendlyError(e: unknown): FriendlyError {
  let message = "Something went wrong. Please try again.";
  if (e instanceof WalletError) message = e.message;
  else if (e instanceof ApiError) {
    message =
      e.code === "network"
        ? "Can't reach the YieldLoan server. Check your connection."
        : e.code === "bad-response"
          ? "The server sent something unexpected."
          : e.message;
  }
  return { message, detail: detailOf(e) };
}
