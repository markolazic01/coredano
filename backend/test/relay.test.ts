import { bech32 } from "@scure/base";
import { describe, expect, it } from "vitest";
import { stakeAddress } from "../src/cardano/address.js";
import { ChainError } from "../src/chain/types.js";
import { RateLimiter, ipKey } from "../src/http/rate-limit.js";
import type { Faucet } from "../src/sdk.js";
import { BORROWER, LENDER, baseAddress, deployment, h } from "./fakes.js";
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

const mainnetAddress = bech32.encode(
  "addr",
  bech32.toWords(Buffer.from(`01${h("11", 28)}${h("12", 28)}`, "hex")),
  200,
);

describe("POST /api/faucet", () => {
  it("sends tUSDC, plus tADA on the devnet, through the injected SDK faucet", async () => {
    const calls: Parameters<Faucet>[] = [];
    const faucet: Faucet = (...args) => {
      calls.push(args);
      return Promise.resolve(h("fa", 32));
    };
    const { app } = makeApp({ faucet });
    const res = await call(app, "/api/faucet", post({ address: BORROWER }));
    expect(res).toEqual({ status: 200, body: { txHash: h("fa", 32) } });
    expect(calls[0]).toEqual([
      deployment,
      BORROWER,
      { usdc: 1_000_000_000n, lovelace: 1_000_000_000n },
    ]);
  });

  it("sends only tUSDC on preprod", async () => {
    const calls: Parameters<Faucet>[] = [];
    const faucet: Faucet = (...args) => {
      calls.push(args);
      return Promise.resolve(h("fa", 32));
    };
    const { app } = makeApp({ faucet, network: "preprod" });
    await call(app, "/api/faucet", post({ address: BORROWER }));
    expect(calls[0]?.[2]).toEqual({ usdc: 1_000_000_000n });
  });

  it("limits each address to two requests an hour", async () => {
    const { app } = makeApp();
    for (const ip of ["1.1.1.1", "2.2.2.2"]) {
      expect((await call(app, "/api/faucet", post({ address: BORROWER }, ip))).status).toBe(200);
    }
    const third = await call(app, "/api/faucet", post({ address: BORROWER }, "3.3.3.3"));
    expect(third.status).toBe(429);
    expect(errorSchema.parse(third.body).error.code).toBe("rate_limited");
  });

  it("limits each IP to ten requests an hour", async () => {
    const { app } = makeApp();
    for (let i = 0; i < 10; i++) {
      const address = baseAddress(i.toString(16).padStart(2, "0"), "22");
      expect((await call(app, "/api/faucet", post({ address }))).status).toBe(200);
    }
    const res = await call(app, "/api/faucet", post({ address: LENDER }));
    expect(res.status).toBe(429);
  });

  it.each([
    ["no body", "", 400],
    ["broken JSON", "{", 400],
    ["no address", {}, 400],
    ["a non-address", { address: "hello" }, 400],
    ["a mainnet address", { address: mainnetAddress }, 400],
    ["a stake address", { address: stakeAddress({ type: "key", hash: h("12", 28) }) }, 400],
  ])("rejects %s", async (_label, body, status) => {
    const res = await call(makeApp().app, "/api/faucet", post(body));
    expect(res.status).toBe(status);
    errorSchema.parse(res.body);
  });

  it("answers 503 without a deployment or a faucet", async () => {
    const noDeploy = await call(
      makeApp({ deployment: () => null }).app,
      "/api/faucet",
      post({ address: BORROWER }),
    );
    expect(noDeploy.status).toBe(503);
    const noFaucet = await call(
      makeApp({ faucet: null }).app,
      "/api/faucet",
      post({ address: BORROWER }),
    );
    expect(errorSchema.parse(noFaucet.body).error.code).toBe("faucet_unavailable");
  });

  it("hides the SDK's error behind a 502", async () => {
    const faucet: Faucet = () => Promise.reject(new Error("mnemonic word list: abandon abandon"));
    const res = await call(makeApp({ faucet }).app, "/api/faucet", post({ address: BORROWER }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("abandon");
  });
});

describe("POST /api/faucet under load", () => {
  it("runs one faucet transaction at a time, so two never spend the same deployer UTxO", async () => {
    let inFlight = 0;
    let most = 0;
    const faucet: Faucet = async () => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return h("fa", 32);
    };
    const { app } = makeApp({ faucet });
    const results = await Promise.all(
      ["01", "02", "03"].map((b) =>
        call(app, "/api/faucet", post({ address: baseAddress(b, "22") })),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(most).toBe(1);
  });

  it("keeps going after a failed faucet transaction", async () => {
    let n = 0;
    const faucet: Faucet = () =>
      n++ === 0 ? Promise.reject(new Error("bad input")) : Promise.resolve(h("fa", 32));
    const { app } = makeApp({ faucet });
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(502);
    expect((await call(app, "/api/faucet", post({ address: LENDER }))).status).toBe(200);
  });

  it("gives the rate-limit slot back when the faucet fails", async () => {
    let n = 0;
    const faucet: Faucet = () =>
      n++ === 0 ? Promise.reject(new Error("bad input")) : Promise.resolve(h("fa", 32));
    const { app } = makeApp({ faucet });
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(502);
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
  });
});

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
