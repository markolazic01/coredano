import { useDeps } from "./deps";
import { useApi } from "./useApi";
import { useConfig, usePrice } from "./useMarket";
import { useWallet } from "./wallet";

/** How far behind the chain tip the indexer may be before we say so. */
export const STALE_AFTER_MS = 5 * 60_000;

export type HealthState = "ok" | "unreachable" | "behind";

export function healthState(
  h:
    | { state: "loading" }
    | { state: "error" }
    | {
        state: "ready";
        data: {
          tip: { time: string | number } | null;
          indexer?: { state: string } | undefined;
        };
      },
  now: number,
): HealthState {
  if (h.state === "error") return "unreachable";
  if (h.state === "loading") return "ok";
  const { tip, indexer } = h.data;
  // idle, starting, stale or error: the lists may be missing or behind
  if (indexer && indexer.state !== "synced") return "behind";
  if (tip === null) return "behind";
  const t =
    typeof tip.time === "number"
      ? tip.time * (tip.time < 1e12 ? 1000 : 1)
      : Date.parse(tip.time);
  return Number.isFinite(t) && now - t > STALE_AFTER_MS ? "behind" : "ok";
}

/** UX_SPEC.md section 3: wrong network, paused, and stale-data bars (DATA-2). */
export function Banners() {
  const { env, now } = useDeps();
  const { machine, recheck } = useWallet();
  const config = useConfig();
  const health = useApi((a) => a.health(), "health", {
    pollMs: 15_000,
    keepStale: false,
  });
  const issue = machine.kind === "connected" ? machine.issue : null;
  const net =
    env.network === "devnet"
      ? "the devnet"
      : env.network === "preview"
        ? "Preview"
        : "Preprod";
  const price = usePrice();
  const hs = healthState(health, now());
  return (
    <div className="banners">
      {issue === "wrong-network" && (
        <div className="banner banner--warn" role="alert">
          Your wallet is on another network. YieldLoan runs on {net}. Switch in
          your wallet.
          <button type="button" className="btn-link" onClick={recheck}>
            Check again
          </button>
        </div>
      )}
      {issue === "account-changed" && (
        <div className="banner banner--warn" role="alert">
          Your wallet switched account. Disconnect and connect again to use the
          new one.
        </div>
      )}
      {issue === "locked" && (
        <div className="banner banner--warn" role="alert">
          Your wallet is locked or not answering. Unlock it to continue.
          <button type="button" className="btn-link" onClick={recheck}>
            Check again
          </button>
        </div>
      )}
      {config.state === "ready" && config.data.settings.paused && (
        <div className="banner" role="status">
          New loans are paused. Existing loans are not affected.
        </div>
      )}
      {price.state === "ready" && !price.data.fresh && (
        <div className="banner" role="status">
          The price is being updated. New loans wait until it is fresh; existing
          loans are not affected.
        </div>
      )}
      {hs === "unreachable" && (
        <div className="banner" role="status">
          Can't reach the YieldLoan server. Showing the last numbers we had.
        </div>
      )}
      {hs === "behind" && (
        <div className="banner" role="status">
          Catching up with the chain. Numbers may be a few minutes old.
        </div>
      )}
    </div>
  );
}
