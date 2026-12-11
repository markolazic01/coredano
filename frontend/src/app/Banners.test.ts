import { describe, expect, it } from "vitest";

import { healthSchema } from "../lib/api/schemas";
import { healthState, STALE_AFTER_MS } from "./Banners";

const NOW = Date.UTC(2026, 11, 12);
const tip = { slot: 1, time: new Date(NOW).toISOString() };
const ready = (state: string) => ({
  state: "ready" as const,
  data: { tip, indexer: { state } },
});

describe("healthState (DATA-2, API-1)", () => {
  it("is ok only while the indexer is synced", () => {
    expect(healthState(ready("synced"), NOW)).toBe("ok");
  });

  it.each(["idle", "starting", "stale", "error"])("is behind while %s", (s) => {
    expect(healthState(ready(s), NOW)).toBe("behind");
  });

  it("is behind with no tip yet, or a tip older than the limit", () => {
    expect(healthState({ state: "ready", data: { tip: null } }, NOW)).toBe(
      "behind",
    );
    const old = { slot: 1, time: NOW - STALE_AFTER_MS - 1 };
    expect(healthState({ state: "ready", data: { tip: old } }, NOW)).toBe(
      "behind",
    );
  });

  it("is unreachable on error and ok while loading", () => {
    expect(healthState({ state: "error" }, NOW)).toBe("unreachable");
    expect(healthState({ state: "loading" }, NOW)).toBe("ok");
  });
});

describe("healthSchema", () => {
  // Regression: the backend answers ok: false while not synced; the old schema
  // (ok: true only, a "syncing" state) turned that into "server unreachable".
  it("parses the backend's IndexerReport while it is not synced", () => {
    const body = {
      ok: false,
      network: "devnet",
      tip: null,
      indexer: {
        state: "stale",
        reason: null,
        lastSyncAt: null,
        lagMs: 90_000,
        lastError: "timeout",
        skipped: 0,
        undecodable: 0,
        resets: 0,
      },
    };
    expect(healthSchema.parse(body).indexer?.state).toBe("stale");
  });

  it("rejects an unknown indexer state", () => {
    const body = {
      ok: true,
      network: "devnet",
      tip,
      indexer: { state: "syncing" },
    };
    expect(() => healthSchema.parse(body)).toThrow();
  });
});
