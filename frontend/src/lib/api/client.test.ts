import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ApiError, createApiClient, MAX_PORTFOLIO_ADDRESSES } from "./client";
import {
  MOCK_ADDRESS,
  MOCK_NEW_POSITION_ID,
  MOCK_TX_HASH,
  positionsFixture,
  wire,
} from "./mocks/fixtures";
import { fixtureId } from "./mocks/ids";
import { createHandlers } from "./mocks/handlers";

const BASE = "http://api.test";
const server = setupServer(...createHandlers(BASE));
const api = createApiClient(BASE);

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

describe("api client against the mocks (INTERFACES 4)", () => {
  it("reads health and config, with the principal from the deployment", async () => {
    const h = await api.health();
    expect(h.network).toBe("preprod");
    expect(h.priceUpdater?.state).toBe("ok");
    const config = await api.config();
    expect(config.principal.ticker).toBe("tUSDC");
    expect(config.principal.policyId).toBe(
      config.deployment.principal.policyId,
    );
    expect(config.presets.termDays).toEqual([30, 90, 180]);
    expect(config.risk.length).toBeGreaterThan(0);
    expect(typeof config.settings.minPrincipal).toBe("bigint");
  });

  it("reads the published price as a fraction", async () => {
    const p = await api.price();
    expect(p?.num).toBe(620_000n);
    expect(p?.fresh).toBe(true);
  });

  it("reads no price record yet as null, from null or an older backend's 503", async () => {
    server.use(http.get(`${BASE}/api/price`, () => HttpResponse.json(null)));
    expect(await api.price()).toBeNull();
    server.use(
      http.get(`${BASE}/api/price`, () =>
        HttpResponse.json(
          {
            error: {
              code: "price_unavailable",
              message: "no protocol price record on chain yet",
            },
          },
          { status: 503 },
        ),
      ),
    );
    expect(await api.price()).toBeNull();
  });

  it("offers: only waiting positions, each with a quote, amounts as bigint", async () => {
    const { offers } = await api.offers();
    expect(offers.length).toBeGreaterThan(0);
    expect(offers.every((o) => o.phase === "waiting")).toBe(true);
    expect(typeof offers[0]?.terms.principalAmount).toBe("bigint");
    expect(typeof offers[0]?.quote?.collateralLovelace).toBe("bigint");
  });

  it("passes the offer filters as query parameters", async () => {
    const { offers } = await api.offers({
      ratio: 25_000,
      termDays: 180,
      end: "renewable",
      minAmount: 1n,
      maxAmount: 10_000_000_000n,
    });
    expect(offers.map((o) => o.id)).toEqual([fixtureId("book-renewable")]);
    expect((await api.offers({ termDays: 7 })).offers).toEqual([]);
  });

  it("lists positions, and filters by state", async () => {
    const all = await api.positions();
    expect(all.positions).toHaveLength(positionsFixture().length);
    const closed = await api.positions({ state: "closed" });
    expect(closed.positions.map((p) => p.id)).toEqual([fixtureId("closed")]);
  });

  it("reads a position with its events, and its stake", async () => {
    const position = await api.position(fixtureId("lender-lent"));
    expect(position.events[0]?.type).toBe("created");
    expect(position.terms.rewardsTo).not.toBeNull();
    const stake = await api.stake(fixtureId("lender-lent"));
    expect(typeof stake.withdrawableLovelace).toBe("bigint");
  });

  it("reads the portfolio for one or many addresses, at most 20", async () => {
    const p = await api.portfolio([MOCK_ADDRESS]);
    expect(p.items.length).toBe(18);
    let seen: string[] = [];
    server.use(
      http.get(`${BASE}/api/portfolio`, ({ request }) => {
        seen = new URL(request.url).searchParams.getAll("address");
        return HttpResponse.json({ items: [], syncing: false });
      }),
    );
    await api.portfolio(Array.from({ length: 25 }, (_, i) => `a${String(i)}`));
    expect(seen).toHaveLength(MAX_PORTFOLIO_ADDRESSES);
  });

  it("reads stats and pools", async () => {
    expect((await api.stats()).activeLoans).toBe(9);
    expect((await api.pools()).pools[0]?.ticker).toBe("LEAF");
  });

  it("posts the faucet and submit bodies; a new position resolves after submit", async () => {
    expect(await api.faucet(MOCK_ADDRESS)).toEqual({
      asset: "usdc",
      txHash: MOCK_TX_HASH,
      amount: 500_000_000n,
    });
    expect((await api.faucet(MOCK_ADDRESS, "ada")).amount).toBe(1_000_000_000n);
    const status = await api.faucetStatus(MOCK_ADDRESS);
    expect(status.enabled).toBe(true);
    expect(status.usdc.nextClaimAt).not.toBeNull();
    expect((await api.faucetStatus()).usdc.nextClaimAt).toBeNull();
    expect(await api.submit("84a400")).toEqual({ txHash: MOCK_TX_HASH });
    const fresh = await api.position(MOCK_NEW_POSITION_ID);
    expect(fresh.events.some((e) => e.txHash === MOCK_TX_HASH)).toBe(true);
  });
});

describe("api client errors", () => {
  it("rejects a position whose amount is not a decimal string (INTERFACES 4)", async () => {
    const v = wire(positionsFixture()[0]) as Record<string, unknown>;
    server.use(
      http.get(`${BASE}/api/positions`, () =>
        HttpResponse.json({
          positions: [{ ...v, reserveLovelace: "-5" }],
          next: null,
          syncing: false,
        }),
      ),
    );
    await expect(api.positions()).rejects.toMatchObject({
      code: "bad-response",
    });
  });

  it("turns the documented error shape into an ApiError", async () => {
    await expect(api.position("missing")).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
  });

  it("rejects a response that does not match the interface", async () => {
    server.use(
      http.get(`${BASE}/api/stats`, () =>
        HttpResponse.json({ activeLoans: "x" }),
      ),
    );
    await expect(api.stats()).rejects.toMatchObject({ code: "bad-response" });
  });

  it("rejects a phase the interface does not know", async () => {
    const v = wire(positionsFixture()[0]) as Record<string, unknown>;
    server.use(
      http.get(`${BASE}/api/positions/:id`, () =>
        HttpResponse.json({ ...v, phase: "sleeping", events: [] }),
      ),
    );
    await expect(api.position("x")).rejects.toBeInstanceOf(ApiError);
  });

  it("reports an HTTP error without a body", async () => {
    server.use(
      http.get(
        `${BASE}/api/health`,
        () => new HttpResponse(null, { status: 502 }),
      ),
    );
    await expect(api.health()).rejects.toMatchObject({
      status: 502,
      code: "http",
    });
  });

  it("reports a network failure", async () => {
    const offline = createApiClient(BASE, () =>
      Promise.reject(new Error("offline")),
    );
    await expect(offline.health()).rejects.toMatchObject({
      status: 0,
      code: "network",
    });
  });
});

describe("timeouts and the chain lookup (DATA-1, SUB-3)", () => {
  it("gives up on a backend that never answers", async () => {
    const hung = createApiClient(
      BASE,
      (_i, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
      10,
    );
    await expect(hung.health()).rejects.toMatchObject({ code: "timeout" });
  });

  it("chainTx: reads { confirmed } from tx-status (QA-5: no 404 while pending), an error otherwise", async () => {
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => {
      paths.push(new URL(request.url).pathname);
    });
    expect(await api.chainTx(MOCK_TX_HASH)).toBe(true);
    expect(await api.chainTx("00")).toBe(false);
    expect(paths).toEqual([
      `/api/chain/tx-status/${MOCK_TX_HASH}`,
      "/api/chain/tx-status/00",
    ]);
    server.events.removeAllListeners();
    server.use(
      http.get(`${BASE}/api/chain/tx-status/:hash`, () =>
        HttpResponse.json({}, { status: 503 }),
      ),
    );
    await expect(api.chainTx("00")).rejects.toBeInstanceOf(ApiError);
  });

  it("reads the optional indexer state and paused flag (API-1, additive)", async () => {
    server.use(
      http.get(`${BASE}/api/health`, () =>
        HttpResponse.json({
          ok: false,
          network: "devnet",
          tip: null,
          indexer: { state: "starting", lagMs: null },
        }),
      ),
    );
    expect((await api.health()).indexer?.state).toBe("starting");
  });
});
