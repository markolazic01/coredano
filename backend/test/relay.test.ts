import { describe, expect, it } from "vitest";
import { ChainError } from "../src/chain/types.js";
import { RateLimiter, ipKey } from "../src/http/rate-limit.js";
import { h } from "./fakes.js";
import { NOW, makeApp } from "./helpers.js";
import { errorSchema } from "./contract.js";

const post = (body: unknown, ip = "10.0.0.1") => ({
  method: "POST",
  headers: { "Content-Type": "application/json", "x-test-ip": ip },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

async function call(app: ReturnType<typeof makeApp>["app"], path: string, init: RequestInit) {
  const res = await app.request(path, init);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("POST /api/submit", () => {
  it("relays a signed transaction", async () => {
    const seen: string[] = [];
    const submitTx = (cbor: string) => {
      seen.push(cbor);
      return Promise.resolve(h("5e", 32));
    };
    const res = await call(makeApp({ submitTx }).app, "/api/submit", post({ cbor: "84A400" }));
    expect(res).toEqual({ status: 200, body: { txHash: h("5e", 32) } });
    expect(seen).toEqual(["84a400"]);
  });

  it.each([
    ["no cbor", {}],
    ["odd-length hex", { cbor: "84a" }],
    ["non-hex", { cbor: "zz" }],
    ["an oversized transaction", { cbor: "00".repeat(16_385) }],
  ])("rejects %s", async (_label, body) => {
    const res = await call(makeApp().app, "/api/submit", post(body));
    expect(res.status).toBe(400);
    errorSchema.parse(res.body);
  });

  it("passes the ledger's rejection back as a 400", async () => {
    const submitTx = () => Promise.reject(new ChainError(400, "ValueNotConservedUTxO"));
    const res = await call(makeApp({ submitTx }).app, "/api/submit", post({ cbor: "84" }));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "submit_rejected", message: "ValueNotConservedUTxO" },
    });
  });

  it("reports an unreachable chain as a 502 and a missing one as a 503", async () => {
    const down = () => Promise.reject(new Error("ECONNREFUSED"));
    const res = await call(makeApp({ submitTx: down }).app, "/api/submit", post({ cbor: "84" }));
    expect(errorSchema.parse(res.body).error.code).toBe("submit_failed");
    const none = await call(makeApp({ submitTx: null }).app, "/api/submit", post({ cbor: "84" }));
    expect(none.status).toBe(503);
  });

  it("limits each IP to thirty submissions a minute", async () => {
    const { app } = makeApp();
    for (let i = 0; i < 30; i++) await app.request("/api/submit", post({ cbor: "84" }));
    expect((await call(app, "/api/submit", post({ cbor: "84" }))).status).toBe(429);
  });
});

describe("RateLimiter", () => {
  it("frees a key once its window passes and prunes idle keys", () => {
    let now = NOW;
    const limiter = new RateLimiter(1, 1000, () => now, 2);
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
    expect(limiter.allows("a")).toBe(false);
    now += 1000;
    expect(limiter.allows("a")).toBe(true);
    expect(limiter.take("b")).toBe(true);
    expect(limiter.take("c")).toBe(true);
    expect(limiter.take("a")).toBe(true);
  });
});

describe("RateLimiter memory", () => {
  it("never holds more than maxKeys, even when every key is inside its window", () => {
    const limiter = new RateLimiter(1, 1000, () => NOW, 2);
    for (const key of ["a", "b", "c", "d"]) limiter.take(key);
    expect(limiter.size).toBe(2);
  });
});

describe("ipKey", () => {
  it("keys IPv6 by its /64, so one host cannot rotate through its own prefix", () => {
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe(ipKey("2001:db8:1:2:bbbb::9"));
    expect(ipKey("2001:db8:1:2::1")).not.toBe(ipKey("2001:db8:1:3::1"));
  });

  it("keeps IPv4, including IPv4-mapped IPv6, as the address", () => {
    expect(ipKey("10.0.0.1")).toBe("10.0.0.1");
    expect(ipKey("::ffff:10.0.0.1")).toBe("10.0.0.1");
  });
});
