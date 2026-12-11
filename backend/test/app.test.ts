import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/logger.js";

const base = {
  network: "devnet" as const,
  frontendOrigin: "http://localhost:5173",
  logger: createLogger("silent"),
};

describe("app scaffold", () => {
  it("GET /api/health reports the network and the indexed tip", async () => {
    const app = createApp({ ...base, tip: () => ({ slot: 42, time: Date.UTC(2026, 11, 11) }) });
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      network: "devnet",
      tip: { slot: 42, time: "2026-12-11T00:00:00.000Z" },
    });
  });

  it("returns the documented error shape for an unknown route", async () => {
    const app = createApp({ ...base, tip: () => null });
    const res = await app.request("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "no such route" } });
  });

  it("allows CORS only from the frontend origin", async () => {
    const app = createApp({ ...base, tip: () => null });
    const ok = await app.request("/api/health", { headers: { Origin: "http://localhost:5173" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const evil = await app.request("/api/health", { headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });

  it("hides internal errors behind a generic 500", async () => {
    const app = createApp({
      ...base,
      tip: () => {
        throw new Error("db exploded at /secret/path");
      },
    });
    const res = await app.request("/api/health");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "internal", message: "internal error" } });
  });
});
