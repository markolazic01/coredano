import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { Store } from "../src/store.js";
import { BORROWER, LENDER, active, baseAddress, deployment, h, offer } from "./fakes.js";
import { NOW, getJson, makeApp } from "./helpers.js";
import {
  errorSchema,
  eventSchema,
  healthSchema,
  loanViewSchema,
  offerViewSchema,
  statsSchema,
} from "./contract.js";

const name = (byte: string) => h(byte, 32);
const ref = (byte: string) => ({ txHash: h(byte, 32), outputIndex: 0 });
const point = (byte: string, time: number) => ({ txHash: h(byte, 32), slot: 1, time });
const HOUR = 3_600_000;

let store: Store;
let app: ReturnType<typeof makeApp>["app"];

beforeEach(() => {
  store = new Store();
  // O1: open, 400 tUSDC against 2,000 ADA, 40% at $0.50.
  store.upsertLive(offer(name("01"), ref("01")));
  store.addEvent(name("01"), "created", point("01", NOW - HOUR));
  // O2: cancelled.
  store.upsertLive(offer(name("02"), ref("02")));
  store.closePosition(name("02"), "cancelled", NOW - HOUR);
  // O3: expired.
  store.upsertLive({ ...offer(name("03"), ref("03")), expiresAt: NOW - 1 });
  // O4: 30 days, 100 tUSDC (10%), with a 1% premium, from another lender.
  store.upsertLive(
    offer(name("04"), ref("04"), {
      durationMs: 30 * 24 * HOUR,
      principalAmount: 100_000_000n,
      repayAmount: 101_000_000n,
      lenderAddress: baseAddress("31", "32"),
    }),
  );
  // L1: in its repay window. L2: repaid. L3: claimed.
  const times = { repayFrom: NOW - HOUR, defaultFrom: NOW + HOUR };
  store.upsertLive(active(name("11"), ref("11"), times), NOW - 60_000);
  store.addEvent(name("11"), "created", point("10", NOW - 3 * HOUR));
  store.addEvent(name("11"), "accepted", point("11", NOW - 2 * HOUR));
  store.upsertLive(active(name("12"), ref("12"), times));
  store.closePosition(name("12"), "repaid", NOW - HOUR / 2);
  store.upsertLive(
    active(name("13"), ref("13"), { repayFrom: NOW - 3 * HOUR, defaultFrom: NOW - 2 * HOUR }),
  );
  store.closePosition(name("13"), "claimed", NOW - HOUR);
  app = makeApp({ store }).app;
});

describe("GET /api/offers", () => {
  it("lists open, unexpired offers in the OfferView shape", async () => {
    const { status, body } = await getJson(app, "/api/offers");
    expect(status).toBe(200);
    const offers = z.object({ offers: z.array(offerViewSchema) }).parse(body).offers;
    expect(offers.map((o) => o.name)).toEqual([name("01"), name("04")]);
    expect(offers[0]).toMatchObject({
      principalAmount: "400000000",
      collateralLovelace: "2000000000",
      loanSizePct: 40,
      lenderAprPct: 6.25,
      lender: { address: LENDER, stake: { type: "key", hash: h("12", 28) } },
    });
  });

  it("adds the repay premium, annualised, to the lender's APR", async () => {
    const { body } = await getJson(app, "/api/offers?minLoanSize=5&term=2592000000");
    const offers = z.object({ offers: z.array(offerViewSchema) }).parse(body).offers;
    // 2,000 ADA * $0.50 * 2.5% = $25 a year on $100, plus $1 per 30 days.
    expect(offers.find((o) => o.name === name("04"))?.lenderAprPct).toBe(37.17);
  });

  it("filters by minimum loan size and by term", async () => {
    const big = await getJson(app, "/api/offers?minLoanSize=30");
    expect((big.body.offers as { name: string }[]).map((o) => o.name)).toEqual([name("01")]);
    const short = await getJson(app, `/api/offers?term=${String(HOUR)}`);
    expect((short.body.offers as { name: string }[]).map((o) => o.name)).toEqual([name("01")]);
  });

  it("reports null ratios while no ADA price is known", async () => {
    const { body } = await getJson(makeApp({ store, adaUsd: () => null }).app, "/api/offers");
    expect((body.offers as { loanSizePct: unknown }[])[0]?.loanSizePct).toBeNull();
  });

  it.each(["minLoanSize=-1", "minLoanSize=abc", "term=0", "term=1.5"])(
    "rejects ?%s with a 400",
    async (query) => {
      const { status, body } = await getJson(app, `/api/offers?${query}`);
      expect(status).toBe(400);
      expect(errorSchema.parse(body).error.code).toBe("bad_request");
    },
  );

  it("lists a lender's own open offers, expired ones included, by payment credential", async () => {
    // Same payment key, another stake part: a multi-address wallet's other address.
    const other = baseAddress("11", "99");
    const { status, body } = await getJson(app, `/api/offers?lender=${other}`);
    expect(status).toBe(200);
    const offers = z.object({ offers: z.array(offerViewSchema) }).parse(body).offers;
    expect(offers.map((o) => o.name)).toEqual([name("01"), name("03")]);
  });

  it("rejects a lender that is not a bech32 address", async () => {
    const { status } = await getJson(app, "/api/offers?lender=nope");
    expect(status).toBe(400);
  });

  it("answers 503 before the contracts are deployed", async () => {
    const { status, body } = await getJson(
      makeApp({ store, deployment: () => null }).app,
      "/api/offers",
    );
    expect(status).toBe(503);
    expect(errorSchema.parse(body).error.code).toBe("not_deployed");
  });
});

describe("GET /api/loans", () => {
  it("splits loans by role, matching the payment credential", async () => {
    const { status, body } = await getJson(app, `/api/loans?address=${BORROWER}`);
    expect(status).toBe(200);
    const loans = z
      .object({ asBorrower: z.array(loanViewSchema), asLender: z.array(loanViewSchema) })
      .parse(body);
    expect(loans.asLender).toEqual([]);
    expect(loans.asBorrower.map((l) => [l.name, l.status])).toEqual([
      [name("11"), "repay-window"],
      [name("12"), "repaid"],
      [name("13"), "defaulted"],
    ]);
    expect(loans.asBorrower[0]).toMatchObject({
      borrowerAddress: BORROWER,
      // The accept transaction's time, stored at index time (LC-08).
      openedAt: new Date(NOW - 60_000).toISOString(),
      // Seen only once active, so the offer's expiry was never observed.
      expiresAt: null,
    });
  });

  it("matches the lender by stake credential alone", async () => {
    const otherPaymentSameStake = baseAddress("99", "12");
    const { body } = await getJson(app, `/api/loans?address=${otherPaymentSameStake}`);
    expect((body.asLender as unknown[]).length).toBe(3);
    expect(body.asBorrower).toEqual([]);
  });

  it("estimates rewards from the staking yield while the collateral is locked", async () => {
    const { body } = await getJson(app, `/api/loans?address=${LENDER}`);
    const [open] = z.array(loanViewSchema).parse(body.asLender);
    // 2,000 ADA at 2.5% for one minute (accepted one minute ago).
    expect(open?.rewardsEarnedLovelace).toBe("95");
  });

  it.each(["", "?address=", "?address=nonsense"])("rejects %s with a 400", async (query) => {
    const { status, body } = await getJson(app, `/api/loans${query}`);
    expect(status).toBe(400);
    errorSchema.parse(body);
  });
});

describe("GET /api/positions/:name", () => {
  it("returns an offer with its events", async () => {
    const { status, body } = await getJson(app, `/api/positions/${name("01")}`);
    expect(status).toBe(200);
    const parsed = offerViewSchema.extend({ events: z.array(eventSchema) }).parse(body);
    expect(parsed.events).toEqual([
      { type: "created", txHash: h("01", 32), time: new Date(NOW - HOUR).toISOString() },
    ]);
  });

  it("returns a loan in the LoanView shape", async () => {
    const { body } = await getJson(app, `/api/positions/${name("11")}`);
    const parsed = loanViewSchema.extend({ events: z.array(eventSchema) }).parse(body);
    expect(parsed.events.map((e) => e.type)).toEqual(["created", "accepted"]);
  });

  it("404s an unknown position and 400s a malformed name", async () => {
    expect((await getJson(app, `/api/positions/${name("ff")}`)).status).toBe(404);
    const bad = await getJson(app, "/api/positions/xyz");
    expect(bad.status).toBe(400);
    errorSchema.parse(bad.body);
  });
});

describe("GET /api/stats and /api/config", () => {
  it("aggregates the market, without expired offers", async () => {
    const { body } = await getJson(app, "/api/stats");
    expect(statsSchema.parse(body)).toEqual({
      // O1 400 + O4 100; O3 (400) expired and can't be taken.
      offeredPrincipal: "500000000",
      lockedLovelace: "2000000000",
      activeLoans: 1,
      repaidLoans: 1,
      defaultedLoans: 1,
      uniqueLenders: 2,
      syncing: false,
    });
  });

  it("returns the deployment plus the ADA price and its age", async () => {
    const { body } = await getJson(app, "/api/config");
    expect(body).toEqual({
      ...deployment,
      adaUsd: 0.5,
      adaUsdAt: new Date(NOW).toISOString(),
      paused: false,
    });
    const none = await getJson(makeApp({ store, adaUsd: () => null }).app, "/api/config");
    expect(none.body).toMatchObject({ adaUsd: null, adaUsdAt: null });
  });

  it("serves the live pause flag, and leaves it out until it is known (LC-15)", async () => {
    const paused = await getJson(makeApp({ store, paused: () => true }).app, "/api/config");
    expect(paused.body).toMatchObject({ paused: true });
    const unknown = await getJson(makeApp({ store, paused: () => null }).app, "/api/config");
    expect(unknown.body).not.toHaveProperty("paused");
  });
});

describe("loan status", () => {
  it("is active before repay_from and claimable from default_from", async () => {
    const early = makeApp({ store, chainNow: () => NOW - 2 * HOUR }).app;
    const late = makeApp({ store, chainNow: () => NOW + HOUR }).app;
    const status = async (a: typeof app) =>
      ((await getJson(a, `/api/positions/${name("11")}`)).body as { status: string }).status;
    expect(await status(early)).toBe("active");
    expect(await status(late)).toBe("claimable");
  });
});

describe("offer status (LC-09)", () => {
  const statusOf = async (n: string, a = app) =>
    offerViewSchema
      .extend({ events: z.array(eventSchema) })
      .parse((await getJson(a, `/api/positions/${n}`)).body);

  it("is open, expired or cancelled, with closedAt for a cancelled offer", async () => {
    expect((await statusOf(name("01"))).status).toBe("open");
    expect((await statusOf(name("03"))).status).toBe("expired");
    const cancelled = await statusOf(name("02"));
    expect(cancelled).toMatchObject({
      status: "cancelled",
      closedAt: new Date(NOW - HOUR).toISOString(),
    });
  });

  it("turns expired exactly at expiresAt, by the chain's clock", async () => {
    store.upsertLive({ ...offer(name("05"), ref("05")), expiresAt: NOW });
    const before = makeApp({ store, chainNow: () => NOW - 1 }).app;
    expect((await statusOf(name("05"), before)).status).toBe("open");
    expect((await statusOf(name("05"))).status).toBe("expired");
  });

  it("labels a lender's own expired offer so it can be cancelled (LC-01)", async () => {
    const { body } = await getJson(app, `/api/offers?lender=${LENDER}`);
    const offers = z.object({ offers: z.array(offerViewSchema) }).parse(body).offers;
    expect(offers.map((o) => [o.name, o.status])).toEqual([
      [name("01"), "open"],
      [name("03"), "expired"],
    ]);
  });
});

describe("syncing flag and health (API-1)", () => {
  it("marks every list while the index is not synced", async () => {
    const syncing = makeApp({ store, syncing: () => true }).app;
    for (const path of ["/api/offers", `/api/loans?address=${LENDER}`, "/api/stats"]) {
      expect((await getJson(syncing, path)).body.syncing).toBe(true);
      expect((await getJson(app, path)).body.syncing).toBe(false);
    }
  });

  it("reports the indexer state, ok only when synced", async () => {
    const synced = healthSchema.parse((await getJson(app, "/api/health")).body);
    expect(synced).toMatchObject({ ok: true, indexer: { state: "synced" } });
    const idle = makeApp({
      store,
      indexer: () => ({
        state: "idle",
        reason: "not_deployed",
        lastSyncAt: null,
        lagMs: null,
        lastError: null,
        skipped: 0,
        undecodable: 0,
        resets: 0,
      }),
    }).app;
    const health = healthSchema.parse((await getJson(idle, "/api/health")).body);
    expect(health).toMatchObject({ ok: false, indexer: { state: "idle", reason: "not_deployed" } });
  });
});

describe("loan size filter without a price (PRICE-1)", () => {
  it("answers 503 price_unavailable instead of hiding every offer", async () => {
    const noPrice = makeApp({ store, adaUsd: () => null }).app;
    const { status, body } = await getJson(noPrice, "/api/offers?minLoanSize=10");
    expect(status).toBe(503);
    expect(errorSchema.parse(body).error.code).toBe("price_unavailable");
    expect((await getJson(noPrice, "/api/offers")).status).toBe(200);
  });
});
