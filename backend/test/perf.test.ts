import { describe, expect, it } from "vitest";
import { Store } from "../src/store.js";
import { offer } from "./fakes.js";
import { makeApp } from "./helpers.js";

const OFFERS = 1000;
const BUDGET_MS = 50;

describe("GET /api/offers performance (QUALITY.md, Performance)", () => {
  it(`answers in under ${String(BUDGET_MS)} ms with ${String(OFFERS)} offers`, async () => {
    const store = new Store();
    store.transaction(() => {
      for (let i = 0; i < OFFERS; i++) {
        const name = i.toString(16).padStart(64, "0");
        store.upsertLive(offer(name, { txHash: name, outputIndex: 0 }));
      }
    });
    const { app } = makeApp({ store });
    await app.request("/api/offers");

    const start = performance.now();
    const res = await app.request("/api/offers");
    const body = (await res.json()) as { offers: unknown[] };
    const elapsed = performance.now() - start;

    expect(body.offers).toHaveLength(OFFERS);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
