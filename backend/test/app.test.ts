import { describe, expect, it } from "vitest";
import { Store } from "../src/store.js";
import { healthSchema } from "./contract.js";
import { makeApp } from "./helpers.js";

describe("app scaffold", () => {
  it("GET /api/health reports the network and the indexed tip", async () => {
    const store = new Store();
    store.recordBlock({ height: 1, hash: "b1", slot: 42, time: Date.UTC(2026, 11, 11) });
    const { app } = makeApp({ store });
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(healthSchema.parse(await res.json())).toMatchObject({
      ok: true,
      network: "devnet",
      tip: { slot: 42, time: Date.UTC(2026, 11, 11) },
      indexer: { state: "synced" },
      priceUpdater: { state: "ok" },
    });
  });

  it("reports a null tip before the first sync", async () => {
    const res = await makeApp().app.request("/api/health");
    expect(await res.json()).toMatchObject({ ok: true, tip: null });
  });

  it("returns the documented error shape for an unknown route", async () => {
    const res = await makeApp().app.request("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "no such route" } });
  });

  it("allows CORS only from the frontend origin", async () => {
    const { app } = makeApp();
    const ok = await app.request("/api/health", { headers: { Origin: "http://localhost:5173" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const evil = await app.request("/api/health", { headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });

  it("rejects an oversized body with 413", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/anything", {
      method: "POST",
      body: "x".repeat(70 * 1024),
      headers: { "Content-Type": "application/json", "Content-Length": String(70 * 1024) },
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: { code: "payload_too_large" } });
  });

  it("hides internal errors behind a generic 500", async () => {
    const store = new Store();
    store.close();
    const res = await makeApp({ store }).app.request("/api/health");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "internal", message: "internal error" } });
  });
});
