// Test funds (README, Test funds): GET / POST /api/faucet. FAU-NET (never on mainnet), FAU-ADDR
// (test-network payment addresses only), FAU-RATE (per address and per IP, persisted), FAU-1
// (error mapping, refunds).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bech32 } from "@scure/base";
import { describe, expect, it } from "vitest";
import { stakeAddress } from "../src/cardano/address.js";
import { ChainError } from "../src/chain/types.js";
import { loadConfig } from "../src/config.js";
import { FaucetLedger } from "../src/faucet/ledger.js";
import { faucetError, TESTNET_FAUCET_URL, waitText } from "../src/faucet/service.js";
import { createLogger } from "../src/logger.js";
import { loadSdk } from "../src/sdk.js";
import { errorSchema, faucetClaimSchema, faucetStatusSchema } from "./contract.js";
import { BORROWER, LENDER, LOAN, baseAddress, deployment, h } from "./fakes.js";
import { NOW, fakeSender, makeApp, makeFaucet } from "./helpers.js";

const post = (body: unknown, ip = "10.0.0.1") => ({
  method: "POST",
  headers: { "Content-Type": "application/json", "x-test-ip": ip },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

type App = ReturnType<typeof makeApp>["app"];
async function call(app: App, path: string, init?: RequestInit) {
  const res = await app.request(path, init);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, res };
}

const mainnetAddress = bech32.encode(
  "addr",
  bech32.toWords(Buffer.from(`01${h("11", 28)}${h("12", 28)}`, "hex")),
  200,
);
const scriptTestAddress = bech32.encode(
  "addr_test",
  bech32.toWords(Buffer.from(`70${LOAN}`, "hex")),
  200,
);

type Sent = { address: string; amounts: { usdc: bigint; lovelace?: bigint } }[];
function recording(result: () => Promise<string> = () => Promise.resolve(h("fa", 32))) {
  const sent: Sent = [];
  const sender = fakeSender((address, amounts) => {
    sent.push({ address, amounts });
    return result();
  });
  return { sent, sender };
}

function appWith(opts: Parameters<typeof makeFaucet>[0] = {}) {
  const network =
    opts.network === "preprod" || opts.network === "preview" ? opts.network : "devnet";
  return makeApp({ network, faucet: makeFaucet(opts) }).app;
}

describe("GET /api/faucet", () => {
  it("devnet: 500 tUSDC and 1,000 tADA from the faucet, one claim a minute", async () => {
    const res = await call(appWith(), "/api/faucet");
    expect(res.status).toBe(200);
    expect(faucetStatusSchema.parse(res.body)).toEqual({
      network: "devnet",
      enabled: true,
      cooldownSeconds: 60,
      usdc: {
        amount: "500000000",
        ticker: "tUSDC",
        decimals: 6,
        available: true,
        nextClaimAt: null,
      },
      ada: { amount: "1000000000", available: true, nextClaimAt: null, externalUrl: null },
    });
  });

  it("preprod: tADA links to the official faucet; a sent amount needs a funded faucet wallet", async () => {
    const empty = fakeSender(undefined, { lovelace: 0n, usdc: 10n ** 12n });
    const faucet = makeFaucet({ network: "preprod", sender: empty });
    await faucet.refreshBalance();
    const app = makeApp({ network: "preprod", faucet }).app;
    const body = faucetStatusSchema.parse((await call(app, "/api/faucet")).body);
    expect(body.ada).toMatchObject({ available: false, externalUrl: TESTNET_FAUCET_URL });
    expect(body.usdc.available).toBe(true);
  });

  it("an empty tUSDC balance makes tUSDC unavailable off the devnet", async () => {
    const faucet = makeFaucet({
      network: "preview",
      sender: fakeSender(undefined, { lovelace: 10n ** 10n, usdc: 0n }),
    });
    expect(await faucet.refreshBalance()).toBe("ok");
    expect(faucet.status(null).usdc.available).toBe(false);
    expect(faucet.status(null).ada.available).toBe(true);
  });

  it("says when an address may claim again", async () => {
    const app = appWith();
    await call(app, "/api/faucet", post({ address: BORROWER, asset: "usdc" }));
    const body = faucetStatusSchema.parse(
      (await call(app, `/api/faucet?address=${BORROWER}`)).body,
    );
    expect(body.usdc.nextClaimAt).toBe(NOW + 60_000);
    expect(body.ada.nextClaimAt).toBeNull();
  });

  it("is disabled without a faucet key or a deployment", async () => {
    for (const faucet of [makeFaucet({ open: null }), makeFaucet({ deployment: () => null })]) {
      const body = faucetStatusSchema.parse(faucet.status(null));
      expect(body.enabled).toBe(false);
      expect(body.usdc.available || body.ada.available).toBe(false);
      expect(await faucet.refreshBalance()).toBe("empty");
      expect(await faucet.address()).toBeNull();
    }
  });
});

describe("FAU-NET: never on mainnet", () => {
  it("fails: the service refuses every claim and reports itself disabled", async () => {
    const { sent, sender } = recording();
    const faucet = makeFaucet({ network: "mainnet", sender });
    const app = makeApp({ faucet }).app;
    const status = faucetStatusSchema.parse((await call(app, "/api/faucet")).body);
    expect(status.enabled).toBe(false);
    // No link to a testnet faucet either: the app shows no test-funds control at all.
    expect(status.ada.externalUrl).toBeNull();
    expect(status.usdc.available || status.ada.available).toBe(false);
    const res = await call(app, "/api/faucet", post({ address: BORROWER, asset: "usdc" }));
    expect(res.status).toBe(404);
    expect(errorSchema.parse(res.body).error.code).toBe("faucet_disabled");
    expect(sent).toHaveLength(0);
  });

  it("fails: the backend does not start on mainnet at all", () => {
    expect(() => loadConfig({ CARDANO_NETWORK: "mainnet" })).toThrow("CARDANO_NETWORK");
  });
});

describe("POST /api/faucet", () => {
  it("passes: sends 500 tUSDC from the faucet wallet", async () => {
    const { sent, sender } = recording();
    const res = await call(
      appWith({ sender }),
      "/api/faucet",
      post({ address: BORROWER, asset: "usdc" }),
    );
    expect(res.status).toBe(200);
    expect(faucetClaimSchema.parse(res.body)).toEqual({
      asset: "usdc",
      txHash: h("fa", 32),
      amount: "500000000",
    });
    expect(sent).toEqual([{ address: BORROWER, amounts: { usdc: 500_000_000n } }]);
  });

  it("passes: sends 1,000 tADA on the devnet", async () => {
    const { sent, sender } = recording();
    const res = await call(
      appWith({ sender }),
      "/api/faucet",
      post({ address: BORROWER, asset: "ada" }),
    );
    expect(faucetClaimSchema.parse(res.body).amount).toBe("1000000000");
    expect(sent[0]?.amounts).toEqual({ usdc: 0n, lovelace: 1_000_000_000n });
  });

  it("passes: a stage 1 body without asset means tUSDC", async () => {
    const res = await call(appWith(), "/api/faucet", post({ address: BORROWER }));
    expect(faucetClaimSchema.parse(res.body).asset).toBe("usdc");
  });

  it("fails: tADA with FAUCET_ADA_AMOUNT=0 points to the testnet faucet", async () => {
    const faucet = makeFaucet({
      network: "preprod",
      config: { usdcWhole: 500n, adaLovelace: 0n, cooldownMs: 1000, claimsPerIp: 1, keyed: true },
    });
    const app = makeApp({ network: "preprod", faucet }).app;
    const res = await call(app, "/api/faucet", post({ address: BORROWER, asset: "ada" }));
    expect(res.status).toBe(409);
    const { error } = errorSchema.parse(res.body);
    expect(error.code).toBe("use_external_faucet");
    expect(error.message).toContain(TESTNET_FAUCET_URL);
    expect(faucet.status(null).ada).toMatchObject({ amount: "0", available: false });
  });

  it.each([
    ["no body", "", 400],
    ["broken JSON", "{", 400],
    ["no address", {}, 400],
    ["an unknown asset", { address: BORROWER, asset: "btc" }, 400],
    ["a non-address", { address: "hello" }, 400],
    ["a mainnet address", { address: mainnetAddress }, 400],
    ["a stake address", { address: stakeAddress({ type: "key", hash: h("12", 28) }) }, 400],
    ["an over-long address", { address: `addr_test1${"q".repeat(300)}` }, 400],
  ])("FAU-ADDR fails: rejects %s", async (_label, body, status) => {
    const { sent, sender } = recording();
    const res = await call(appWith({ sender }), "/api/faucet", post(body));
    expect(res.status).toBe(status);
    errorSchema.parse(res.body);
    expect(sent).toHaveLength(0);
  });

  it("FAU-ADDR passes: a script address on the test network is a payment address too", async () => {
    expect(
      (await call(appWith(), "/api/faucet", post({ address: scriptTestAddress }))).status,
    ).toBe(200);
  });

  it("answers 503 without a deployment or a faucet key", async () => {
    const noDeploy = await call(
      appWith({ deployment: () => null }),
      "/api/faucet",
      post({ address: BORROWER }),
    );
    expect(errorSchema.parse(noDeploy.body).error.code).toBe("not_deployed");
    const noKey = await call(appWith({ open: null }), "/api/faucet", post({ address: BORROWER }));
    expect(noKey.status).toBe(503);
    expect(errorSchema.parse(noKey.body).error.code).toBe("faucet_unavailable");
  });

  it("hides the SDK's error behind a 502", async () => {
    const { sender } = recording(() =>
      Promise.reject(new Error("mnemonic word list: abandon abandon")),
    );
    const res = await call(appWith({ sender }), "/api/faucet", post({ address: BORROWER }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("abandon");
  });

  it("re-opens the faucet wallet after a failed open", async () => {
    let opens = 0;
    const faucet = makeFaucet({
      open: () =>
        opens++ === 0 ? Promise.reject(new Error("fetch failed")) : Promise.resolve(fakeSender()),
    });
    const app = makeApp({ faucet }).app;
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(503);
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
  });
});

describe("FAU-RATE: one claim per asset per window, per address and per IP", () => {
  it("fails: a second claim of one asset by one address, with Retry-After", async () => {
    const app = appWith();
    expect((await call(app, "/api/faucet", post({ address: BORROWER }, "1.1.1.1"))).status).toBe(
      200,
    );
    const again = await call(app, "/api/faucet", post({ address: BORROWER }, "2.2.2.2"));
    expect(again.status).toBe(429);
    expect(errorSchema.parse(again.body).error).toEqual({
      code: "rate_limited",
      message: "already claimed; try again in 1 min",
    });
    expect(again.res.headers.get("Retry-After")).toBe("60");
  });

  it("passes: the other asset is its own limit", async () => {
    const app = appWith();
    expect(
      (await call(app, "/api/faucet", post({ address: BORROWER, asset: "usdc" }))).status,
    ).toBe(200);
    expect((await call(app, "/api/faucet", post({ address: BORROWER, asset: "ada" }))).status).toBe(
      200,
    );
  });

  it("fails: a second address from one IP; passes with FAUCET_CLAIMS_PER_IP=2", async () => {
    const strict = appWith();
    expect((await call(strict, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
    expect((await call(strict, "/api/faucet", post({ address: LENDER }))).status).toBe(429);
    const lax = appWith({
      config: { usdcWhole: 500n, adaLovelace: 1n, cooldownMs: 60_000, claimsPerIp: 2, keyed: true },
    });
    expect((await call(lax, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
    expect((await call(lax, "/api/faucet", post({ address: LENDER }))).status).toBe(200);
    const third = baseAddress("31", "32");
    expect((await call(lax, "/api/faucet", post({ address: third }))).status).toBe(429);
  });

  it("passes: a claim is allowed again once the window has passed", async () => {
    let now = NOW;
    const app = appWith({ now: () => now });
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
    now += 59_999;
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(429);
    now += 1;
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
  });

  it("passes: the limits survive a restart (SQLite)", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "yl-faucet-")), "faucet.sqlite");
    const first = new FaucetLedger(path);
    const app = appWith({ ledger: first });
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
    first.close();
    const restarted = appWith({ ledger: new FaucetLedger(path) });
    expect(
      (await call(restarted, "/api/faucet", post({ address: BORROWER }, "9.9.9.9"))).status,
    ).toBe(429);
  });

  it("passes: a failed send gives both slots back", async () => {
    let n = 0;
    const { sender } = recording(() =>
      n++ === 0 ? Promise.reject(new Error("bad input")) : Promise.resolve(h("fa", 32)),
    );
    const app = appWith({ sender });
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(502);
    expect((await call(app, "/api/faucet", post({ address: BORROWER }))).status).toBe(200);
  });

  it("passes: two claims at once for one address send once", async () => {
    const { sent, sender } = recording(
      () =>
        new Promise((r) =>
          setTimeout(() => {
            r(h("fa", 32));
          }, 5),
        ),
    );
    const app = appWith({ sender });
    const results = await Promise.all([
      call(app, "/api/faucet", post({ address: BORROWER }, "1.1.1.1")),
      call(app, "/api/faucet", post({ address: BORROWER }, "2.2.2.2")),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
    expect(sent).toHaveLength(1);
  });
});

describe("faucet under load", () => {
  it("runs one transaction at a time, so two never spend the same faucet UTxO", async () => {
    let inFlight = 0;
    let most = 0;
    const sender = fakeSender(async () => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return h("fa", 32);
    });
    const app = appWith({ sender });
    const results = await Promise.all(
      ["01", "02", "03"].map((b, i) =>
        call(app, "/api/faucet", post({ address: baseAddress(b, "22") }, `10.0.0.${String(i)}`)),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(most).toBe(1);
  });

  it("a faucet_empty failure marks the asset unavailable until the balance is re-read", async () => {
    const { sender } = recording(() =>
      Promise.reject(new Error("not enough tUSDC in the faucet wallet")),
    );
    const faucet = makeFaucet({ network: "preprod", sender });
    await faucet.refreshBalance();
    const app = makeApp({ network: "preprod", faucet }).app;
    const res = await call(app, "/api/faucet", post({ address: BORROWER }));
    expect(errorSchema.parse(res.body).error.code).toBe("faucet_empty");
    expect(faucet.status(null).usdc.available).toBe(false);
  });
});

describe("faucet errors (FAU-1)", () => {
  it.each([
    [new Error("no mnemonic: set FAUCET_MNEMONIC"), 503, "faucet_unavailable"],
    [new Error("UTxO Balance Insufficient"), 503, "faucet_empty"],
    [new Error("not enough tADA in the faucet wallet"), 503, "faucet_empty"],
    [new Error(`transaction ${h("ab", 32)} was not confirmed`), 504, "faucet_timeout"],
    [new ChainError(500, "boom"), 503, "chain_unavailable"],
    [new TypeError("fetch failed"), 503, "chain_unavailable"],
    [new DOMException("timed out", "TimeoutError"), 503, "chain_unavailable"],
    [new Error("script evaluation failed"), 502, "faucet_failed"],
    ["a string", 502, "faucet_failed"],
  ])("maps %s to %i %s", (err, status, code) => {
    expect(faucetError(err)).toMatchObject({ status, code });
  });

  it("waitText reads as minutes and hours", () => {
    expect(waitText(1)).toBe("1 min");
    expect(waitText(6 * 3_600_000)).toBe("6 h");
    expect(waitText(5 * 3_600_000 + 12 * 60_000)).toBe("5 h 12 min");
  });
});

describe("faucet config", () => {
  it("devnet defaults: 500 tUSDC, 1,000 tADA, 60 s, one claim per IP", () => {
    expect(loadConfig({}).faucet).toEqual({
      usdcWhole: 500n,
      adaLovelace: 1_000_000_000n,
      cooldownMs: 60_000,
      claimsPerIp: 1,
      keyed: false,
    });
  });

  it("testnet defaults: no tADA from the faucet wallet and 6 hours; every key can be set", () => {
    for (const network of ["preview", "preprod"]) {
      expect(loadConfig({ CARDANO_NETWORK: network }).faucet).toMatchObject({
        adaLovelace: 0n,
        cooldownMs: 21_600_000,
      });
    }
    expect(
      loadConfig({ CARDANO_NETWORK: "preview", FAUCET_ADA_AMOUNT: "5" }).faucet.adaLovelace,
    ).toBe(5_000_000n);
    expect(
      loadConfig({
        CARDANO_NETWORK: "preview",
        FAUCET_MNEMONIC: "a b",
        FAUCET_USDC_AMOUNT: "100",
        FAUCET_ADA_AMOUNT: "0",
        FAUCET_COOLDOWN_SECONDS: "3600",
        FAUCET_CLAIMS_PER_IP: "3",
      }).faucet,
    ).toEqual({
      usdcWhole: 100n,
      adaLovelace: 0n,
      cooldownMs: 3_600_000,
      claimsPerIp: 3,
      keyed: true,
    });
  });

  it("rejects a negative amount or a zero cooldown, naming the key only", () => {
    expect(() => loadConfig({ FAUCET_ADA_AMOUNT: "-1" })).toThrow("FAUCET_ADA_AMOUNT");
    expect(() => loadConfig({ FAUCET_COOLDOWN_SECONDS: "0" })).toThrow("FAUCET_COOLDOWN_SECONDS");
  });
});

describe("loadSdk faucet key (FAU-1)", () => {
  const logger = createLogger("silent");
  const sdkDir = (loadEnv: string) => {
    const dir = mkdtempSync(join(tmpdir(), "yl-sdk-"));
    writeFileSync(join(dir, "index.js"), "export function decodePosition() { return null; }\n");
    writeFileSync(
      join(dir, "node.js"),
      `export async function openFaucet(d) { return { address: d.network }; }\nexport function loadEnv() { ${loadEnv} }\n`,
    );
    return dir;
  };

  it("fails: no FAUCET_MNEMONIC (even with a deployer key) disables the faucet", async () => {
    const noKey = "return { deployerMnemonic: ['abandon'], faucetMnemonic: [] };";
    expect((await loadSdk(sdkDir(noKey), logger)).openFaucet).toBeNull();
    expect((await loadSdk(sdkDir("throw new Error('bad env');"), logger)).openFaucet).toBeNull();
  });

  it("passes: with FAUCET_MNEMONIC it opens the SDK's faucet wallet", async () => {
    const sdk = await loadSdk(sdkDir("return { faucetMnemonic: ['abandon'] };"), logger);
    expect(await sdk.openFaucet?.(deployment)).toEqual({ address: "devnet" });
  });
});
