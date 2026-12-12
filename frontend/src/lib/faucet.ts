// Test funds (README, Test funds): what each faucet row shows, from GET /api/faucet and the
// last claim made in this tab. Pure, so the hook and the components stay thin.
import type { FaucetAsset, FaucetStatus } from "./api/schemas";

/** What this tab did last for an asset. */
export type FaucetLocal =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; txHash: string; amount: bigint }
  | { kind: "error"; error: unknown };

/** One faucet row's state: the button, or why there is none. */
export type FaucetRow =
  | { kind: "get"; amount: bigint }
  | { kind: "sending"; amount: bigint }
  | { kind: "sent"; amount: bigint; txHash: string }
  | { kind: "cooling"; amount: bigint; until: number }
  | { kind: "error"; amount: bigint; error: unknown }
  /** tADA on preview / preprod with nothing to send: the official faucet. */
  | { kind: "external"; url: string }
  | { kind: "unavailable" };

export function faucetRow(
  status: FaucetStatus,
  asset: FaucetAsset,
  local: FaucetLocal,
  now: number,
): FaucetRow {
  const a = status[asset];
  const amount = a.amount;
  if (local.kind === "sending") return { kind: "sending", amount };
  if (local.kind === "sent")
    return { kind: "sent", amount: local.amount, txHash: local.txHash };
  if (a.nextClaimAt !== null && a.nextClaimAt > now)
    return { kind: "cooling", amount, until: a.nextClaimAt };
  if (a.available && amount > 0n) {
    return local.kind === "error"
      ? { kind: "error", amount, error: local.error }
      : { kind: "get", amount };
  }
  if (asset === "ada" && status.ada.externalUrl !== null)
    return { kind: "external", url: status.ada.externalUrl };
  return { kind: "unavailable" };
}

/** Whether to offer test funds at all: never on mainnet (the backend reports no faucet there). */
export function faucetShown(status: FaucetStatus | null): boolean {
  return status !== null && (status.enabled || status.ada.externalUrl !== null);
}

/** "5h 12m", "42m", "under 1m". */
export function waitLabel(ms: number): string {
  if (ms < 60_000) return "under 1m";
  const minutes = Math.ceil(ms / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)}m`;
  return m === 0 ? `${String(h)}h` : `${String(h)}h ${String(m)}m`;
}
