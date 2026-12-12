import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ApiError, createApiClient } from "./client";
import { MOCK_ADDRESS, MOCK_TX_HASH, offersFixture } from "./mocks/fixtures";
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

describe("api client against the mocks", () => {
  it("reads health and config", async () => {
    expect((await api.health()).network).toBe("devnet");
    const config = await api.config();
    expect(config.principal.ticker).toBe("tUSDC");
    expect(config.adaUsd).toBeGreaterThan(0);
  });

  it("parses amounts to bigint and times to milliseconds", async () => {
    const { offers } = await api.offers();
    expect(offers).toHaveLength(offersFixture.length);
    const first = offers[0];
    expect(typeof first?.principalAmount).toBe("bigint");
    expect(typeof first?.expiresAt).toBe("number");
  });

  it("passes the offer filters as query parameters", async () => {
    const { offers } = await api.offers({
      minLoanSize: 50,
      term: 30 * 86_400_000,
    });
    expect(offers.length).toBeGreaterThan(0);
    expect(
      offers.every(
        (o) => (o.loanSizePct ?? 0) >= 50 && o.durationMs === 30 * 86_400_000,
      ),
    ).toBe(true);
  });

  it("splits loans by role", async () => {
    const loans = await api.loans(MOCK_ADDRESS);
    expect(loans.asBorrower.length).toBeGreaterThan(0);
    expect(loans.asLender.every((l) => l.lender.address === MOCK_ADDRESS)).toBe(
      true,
    );
    expect(typeof loans.asLender[0]?.rewardsEarnedLovelace).toBe("bigint");
  });

  it("reads a position with its events", async () => {
    const name = offersFixture[0]?.name ?? "";
    const position = await api.position(name);
    expect(position.events[0]?.type).toBe("created");
  });

  it("reads stats and market data", async () => {
    expect((await api.stats()).activeLoans).toBe(3);
    expect((await api.adaPrice()).points).toHaveLength(180);
    expect((await api.stakingYield()).points).toHaveLength(10);
    expect((await api.rewards("stake_test1u")).totalLovelace).toBe(5_400_000n);
  });

  it("posts the faucet and submit bodies", async () => {
    expect(await api.faucet(MOCK_ADDRESS)).toEqual({ txHash: MOCK_TX_HASH });
    expect(await api.submit("84a400")).toEqual({ txHash: MOCK_TX_HASH });
  });
});

describe("api client errors", () => {
  it("rejects a lender stake that is not a Credential (INTERFACES.md section 4)", async () => {
    server.use(
      http.get(`${BASE}/api/offers`, () =>
        HttpResponse.json({
          offers: [
            {
              ...offersFixture[0],
              lender: { address: MOCK_ADDRESS, stake: "stake_test1lender" },
            },
          ],
        }),
      ),
    );
    await expect(api.offers()).rejects.toMatchObject({ code: "bad-response" });
  });

  it("turns the documented error shape into an ApiError", async () => {
    await expect(api.position("missing")).rejects.toMatchObject({
      status: 404,
      code: "not-found",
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

  it("rejects an amount that is not a decimal string", async () => {
    server.use(
      http.get(`${BASE}/api/rewards`, () =>
        HttpResponse.json({ totalLovelace: "-5", perEpoch: [] }),
      ),
    );
    await expect(api.rewards("x")).rejects.toBeInstanceOf(ApiError);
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

  it("chainTx: true when on chain, false on 404, an error otherwise", async () => {
    expect(await api.chainTx(MOCK_TX_HASH)).toBe(true);
    expect(await api.chainTx("00")).toBe(false);
    server.use(
      http.get(`${BASE}/api/chain/txs/:hash`, () =>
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
