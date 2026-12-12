// INTERFACES.md section 4.2, every v1 endpoint: each response checked against the strict schema
// in contract.ts, each query parameter with a passing and a refused value.
import { describe, expect, it } from "vitest";
import type { PriceState } from "../src/price/record.js";
import { Store } from "../src/store.js";
import {
  configSchema,
  errorSchema,
  offersSchema,
  portfolioSchema,
  positionDetailSchema,
  positionsSchema,
  poolsSchema,
  priceViewSchema,
  stakeDetailSchema,
  statsSchema,
} from "./contract.js";
import {
  BORROWER,
  BORROWER2,
  CLOCK,
  DAY,
  LENDER,
  LENDER2,
  PAYEE,
  activeDatum,
  baseAddress,
  borrowerUnitOf,
  endedDatum,
  h,
  id,
  keepLending,
  lenderUnitOf,
  offerDatum,
  position,
  settings,
} from "./fakes.js";
import { NOW, RISK, getJson, makeApp } from "./helpers.js";

const at = (tx: string, time = NOW - 100_000) => ({ txHash: h(tx, 32), slot: time / 1000, time });
const ref = (tx: string) => ({ txHash: h(tx, 32), outputIndex: 0 });

const OFFER = id("a1");
const OFFER2 = id("a2");
const EXPIRED = id("a3");
const LOAN = id("b1");
const DEFAULTED = id("c1");
const CANCELLED = id("d1");
const RENEWABLE = id("e1");

/** 0.45 tUSDC per ADA (6 decimals). */
const PRICE: PriceState = {
  current: { num: 450_000n, den: 1n, asOf: NOW - 60_000 },
  next: null,
  nextApply: null,
};

/** A store with one position in each state the UI shows. */
function market(opts: { price?: PriceState | null; paused?: boolean } = {}) {
  const store = new Store();
  const add = (pid: string, d: Parameters<typeof position>[1], tx: string, time?: number) => {
    store.upsertLive(position(pid, d, ref(tx)), at(tx, time));
    store.setHolder(lenderUnitOf(pid), pid, "lender", LENDER, h(tx, 32));
  };
  add(OFFER, offerDatum(), "01", NOW - 500_000);
  store.addEvent(OFFER, "created", at("01", NOW - 500_000), 0, { principalAmount: "100000000" });
  add(
    OFFER2,
    offerDatum({
      ratioBps: 25_000,
      termMs: 90 * DAY,
      end: keepLending(NOW * 2),
      principalAmount: 500_000_000n,
    }),
    "02",
  );
  add(EXPIRED, offerDatum({}, 0, NOW - 1), "03");

  // Opened 30 days less 30 s ago: due in 30 s, inside the 60 s repay window.
  const opened = NOW - 30 * DAY + 30_000;
  add(LOAN, activeDatum({}, { openedAt: opened }), "04");
  store.addEvent(LOAN, "created", at("05", opened - 1000), 0, {});
  store.addEvent(LOAN, "taken", at("04", opened), 0, { collateralLovelace: "150000000" });
  store.addBorrowerToken(borrowerUnitOf(LOAN, 0), LOAN, 0, opened / 1000);
  store.setHolder(borrowerUnitOf(LOAN, 0), LOAN, "borrower", BORROWER, h("04", 32));

  add(DEFAULTED, endedDatum("collateral"), "06");
  store.addEvent(DEFAULTED, "claimed", at("06"), 0, { holds: "collateral" });
  store.addBorrowerToken(borrowerUnitOf(DEFAULTED, 0), DEFAULTED, 0, 1);
  store.setHolder(borrowerUnitOf(DEFAULTED, 0), DEFAULTED, "borrower", BORROWER, h("06", 32));

  add(CANCELLED, offerDatum(), "07");
  store.closePosition(CANCELLED, at("08"));
  store.addEvent(CANCELLED, "closed", at("08"), 0, { from: "offer" });

  add(
    RENEWABLE,
    activeDatum({ end: { kind: "renewable" }, rewardsTo: PAYEE }, { openedAt: NOW - 1000 }),
    "09",
  );

  if (opts.price !== null) store.setSnapshot("price", opts.price ?? PRICE, NOW);
  store.setSnapshot("settings", { ...settings, paused: opts.paused ?? false }, NOW);
  return store;
}

const get = (store: Store, path: string) => getJson(makeApp({ store }).app, path);

describe("GET /api/config", () => {
  it("serves the deployment, live Settings, presets, risk table and network constants", async () => {
    const { status, body } = await get(market(), "/api/config");
    expect(status).toBe(200);
    const c = configSchema.parse(body);
    expect(c).toMatchObject({
      network: "devnet",
      dayMs: DAY,
      presets: { termDays: [30, 90, 180], ratioBps: [25_000, 30_000, 40_000] },
      stakingRateEstimatePct: 2.1,
      epochLengthMs: 60_000,
      explorerUrl: null,
    });
    expect(c.risk).toEqual(RISK);
    expect(c.risk.length).toBeGreaterThan(0);
    expect(c.settings).toMatchObject({ paused: false, minPrincipal: "1000000" });
  });

  it("answers null Settings before they are indexed, and the preview explorer on preview", async () => {
    const { body } = await getJson(makeApp({ network: "preview" }).app, "/api/config");
    const c = configSchema.parse(body);
    expect(c.settings).toBeNull();
    expect(c.explorerUrl).toBe("https://preview.cardanoscan.io");
    expect(c.epochLengthMs).toBe(86_400_000);
  });

  it("answers 503 not_deployed without a deployment file", async () => {
    const { status, body } = await getJson(makeApp({ deployment: () => null }).app, "/api/config");
    expect(status).toBe(503);
    expect(errorSchema.parse(body).error.code).toBe("not_deployed");
  });
});

describe("GET /api/price (SM-PR01, NP-18)", () => {
  it("serves the protocol record with its age and freshness", async () => {
    const { status, body } = await get(market(), "/api/price");
    expect(status).toBe(200);
    expect(priceViewSchema.parse(body)).toEqual({
      num: "450000",
      den: "1",
      asOf: NOW - 60_000,
      adaPrice: 0.45,
      ageMs: 60_000,
      fresh: true,
      maxAgeMs: 900_000,
      pending: null,
      source: "protocol",
    });
  });

  it("SM-T04 is stale past max_price_age_ms, and future-dated records are not fresh", async () => {
    const old = { ...PRICE, current: { ...PRICE.current, asOf: NOW - 900_001 } };
    expect(
      priceViewSchema.parse((await get(market({ price: old }), "/api/price")).body).fresh,
    ).toBe(false);
    const edge = { ...PRICE, current: { ...PRICE.current, asOf: NOW - 900_000 } };
    expect(
      priceViewSchema.parse((await get(market({ price: edge }), "/api/price")).body).fresh,
    ).toBe(true);
    const future = { ...PRICE, current: { ...PRICE.current, asOf: NOW + 1 } };
    const f = priceViewSchema.parse((await get(market({ price: future }), "/api/price")).body);
    expect(f).toMatchObject({ fresh: false, ageMs: 0 });
  });

  it("SM-PR02 shows a pending proposal and when it applies", async () => {
    const pending: PriceState = {
      ...PRICE,
      next: { num: 460_000n, den: 1n, asOf: NOW },
      nextApply: NOW + 60_000,
    };
    const p = priceViewSchema.parse((await get(market({ price: pending }), "/api/price")).body);
    expect(p.pending).toEqual({ num: "460000", den: "1", applyAt: NOW + 60_000 });
  });

  it("answers 503 price_unavailable before any record is indexed", async () => {
    const { status, body } = await get(market({ price: null }), "/api/price");
    expect(status).toBe(503);
    expect(errorSchema.parse(body).error.code).toBe("price_unavailable");
  });
});

describe("GET /api/offers (UC2)", () => {
  it("lists waiting offers only, with risk, yield estimate and a quote at the live price", async () => {
    const { status, body } = await get(market(), "/api/offers");
    expect(status).toBe(200);
    const r = offersSchema.parse(body);
    expect(r.offers.map((o) => o.id).sort()).toEqual([OFFER, OFFER2]);
    const o = r.offers.find((x) => x.id === OFFER);
    expect(o).toMatchObject({
      state: "offer",
      phase: "waiting",
      outcome: null,
      terms: {
        principalAmount: "100000000",
        ratioBps: 30_000,
        termDays: 30,
        end: { kind: "payBack" },
      },
      risk: { label: "safe" },
      estYieldPct: 6.3,
      holders: { lender: LENDER, borrower: null },
      actions: { anyone: ["take"] },
      // 100 tUSDC x 300% / 0.45 = 666.666667 ADA, rounded up.
      quote: { collateralLovelace: "666666667", priceAsOf: NOW - 60_000 },
    });
    expect(r.price?.fresh).toBe(true);
    expect(r.syncing).toBe(false);
  });

  it.each([
    ["ratio=25000", [OFFER2]],
    ["ratio=40000", []],
    ["termDays=30", [OFFER]],
    ["termDays=90", [OFFER2]],
    ["end=keepLending", [OFFER2]],
    ["end=renewable", []],
    ["minAmount=200000000", [OFFER2]],
    ["maxAmount=100000000", [OFFER]],
    ["minAmount=100000000&maxAmount=100000000", [OFFER]],
  ])("filters by %s", async (q, ids) => {
    const r = offersSchema.parse((await get(market(), `/api/offers?${q}`)).body);
    expect(r.offers.map((o) => o.id).sort()).toEqual([...ids].sort());
  });

  it.each(["ratio=abc", "ratio=0", "termDays=-1", "end=forever", "minAmount=1.5", "maxAmount=-3"])(
    "refuses %s with 400 bad_request",
    async (q) => {
      const { status, body } = await get(market(), `/api/offers?${q}`);
      expect(status).toBe(400);
      expect(errorSchema.parse(body).error.code).toBe("bad_request");
    },
  );

  it("SM-T04 / NP-18 gives no quote on a stale or out-of-bounds price", async () => {
    const stale = { ...PRICE, current: { ...PRICE.current, asOf: NOW - 10_000_000 } };
    const r = offersSchema.parse((await get(market({ price: stale }), "/api/offers")).body);
    expect(r.offers.every((o) => o.quote === null)).toBe(true);
    const crazy = { ...PRICE, current: { ...PRICE.current, num: 1n } };
    const r2 = offersSchema.parse((await get(market({ price: crazy }), "/api/offers")).body);
    expect(r2.offers.every((o) => o.quote === null)).toBe(true);
    const none = offersSchema.parse((await get(market({ price: null }), "/api/offers")).body);
    expect(none.price).toBeNull();
    expect(none.offers.every((o) => o.quote === null)).toBe(true);
  });

  it("SM-C06 hides an offer whose reserve is below 3 ADA, which could never be repaid (review 2)", async () => {
    const store = market();
    const small = id("a9");
    const at3 = id("aa");
    store.upsertLive(
      { ...position(small, offerDatum(), ref("31")), reserveLovelace: 2_999_999n },
      at("31"),
    );
    store.upsertLive(
      { ...position(at3, offerDatum(), ref("32")), reserveLovelace: 3_000_000n },
      at("32"),
    );
    const r = offersSchema.parse((await get(store, "/api/offers")).body);
    const ids = r.offers.map((o) => o.id);
    expect(ids).not.toContain(small);
    expect(ids).toContain(at3);
  });

  it("EC-13 while paused nobody can take", async () => {
    const r = offersSchema.parse((await get(market({ paused: true }), "/api/offers")).body);
    expect(r.offers.every((o) => o.actions.anyone.length === 0)).toBe(true);
  });

  it("answers 503 without a deployment", async () => {
    const { status } = await getJson(makeApp({ deployment: () => null }).app, "/api/offers");
    expect(status).toBe(503);
  });
});

describe("GET /api/positions", () => {
  it("lists every position, newest first, in pages with a cursor", async () => {
    const store = market();
    const first = positionsSchema.parse((await get(store, "/api/positions?limit=4")).body);
    expect(first.positions).toHaveLength(4);
    expect(first.positions[0]?.id).toBe(RENEWABLE);
    expect(first.next).not.toBeNull();
    const second = positionsSchema.parse(
      (await get(store, `/api/positions?limit=4&cursor=${first.next ?? ""}`)).body,
    );
    expect(second.next).toBeNull();
    const all = [...first.positions, ...second.positions].map((p) => p.id);
    expect(new Set(all).size).toBe(7);
  });

  it.each([
    ["offer", [OFFER, OFFER2, EXPIRED]],
    ["active", [LOAN, RENEWABLE]],
    ["ended", [DEFAULTED]],
    ["closed", [CANCELLED]],
  ])("filters state=%s", async (state, ids) => {
    const r = positionsSchema.parse((await get(market(), `/api/positions?state=${state}`)).body);
    expect(r.positions.map((p) => p.id).sort()).toEqual([...ids].sort());
  });

  it.each(["limit=0", "limit=101", "state=open", "cursor=abc"])("refuses %s", async (q) => {
    const { status, body } = await get(market(), `/api/positions?${q}`);
    expect(status).toBe(400);
    errorSchema.parse(body);
  });
});

describe("GET /api/positions/:id", () => {
  const detail = async (pid: string, store = market()) => {
    const { status, body } = await get(store, `/api/positions/${pid}`);
    expect(status).toBe(200);
    return positionDetailSchema.parse(body);
  };

  it("UC3 / SM-R02 an active loan in its repay window: dates, holders, actions per role", async () => {
    const p = await detail(LOAN);
    const due = NOW + 30_000;
    expect(p).toMatchObject({
      state: "active",
      phase: "repay-window",
      outcome: null,
      due,
      repayFrom: due - CLOCK.repayWindowMs,
      claimFrom: due + CLOCK.graceMs,
      renewal: null,
      clock: CLOCK,
      collateralLovelace: "150000000",
      holds: null,
      units: { borrower: borrowerUnitOf(LOAN, 0) },
      holders: { lender: LENDER, borrower: BORROWER },
      actions: {
        lender: ["changePool", "transfer"],
        borrower: ["repay", "changeVote", "transfer"],
        anyone: [],
      },
    });
    expect(p.events.map((e) => e.type)).toEqual(["created", "taken"]);
    expect(p.events[1]?.detail).toEqual({ collateralLovelace: "150000000" });
  });

  it("UC6 a running renewable loan shows the next period end and the notice deadline", async () => {
    const p = await detail(RENEWABLE);
    expect(p.phase).toBe("running");
    expect(p.renewal).toEqual({
      nextPeriodEnd: NOW - 1000 + 30 * DAY,
      noticeBy: NOW - 1000 + 30 * DAY - CLOCK.noticeMs,
    });
    expect(p.terms.rewardsTo).toBe(PAYEE);
    expect(p.actions.lender).toContain("giveNotice");
  });

  it("UC7 a defaulted loan: outcome defaulted, the lender closes", async () => {
    const p = await detail(DEFAULTED);
    expect(p).toMatchObject({
      state: "ended",
      phase: "ended",
      outcome: "defaulted",
      holds: "collateral",
    });
    expect(p.actions.lender).toContain("close");
  });

  it("UC8 a closed Offer: outcome cancelled, no UTxO, no holders, no actions", async () => {
    const p = await detail(CANCELLED);
    expect(p).toMatchObject({
      state: "closed",
      phase: "closed",
      outcome: "cancelled",
      utxo: null,
      holders: { lender: null, borrower: null },
      actions: { lender: [], borrower: [], anyone: [] },
    });
    expect(p.stake.registered).toBe(false);
  });

  it("an expired Offer is `expired` and cannot be taken", async () => {
    const p = await detail(EXPIRED);
    expect(p.phase).toBe("expired");
    expect(p.actions.anyone).toEqual([]);
  });

  it("SM-S06 offers withdraw once the stake account has a balance", async () => {
    const store = market();
    const row = store.getPosition(LOAN);
    store.putStakeAccount({
      positionId: LOAN,
      stakeHash: row?.position.stake.scriptHash ?? "",
      rewardAddress: row?.position.stake.rewardAddress ?? "",
      registered: true,
      pool: null,
      drep: null,
      withdrawable: 5n,
      updatedAt: NOW,
    });
    const p = await detail(LOAN, store);
    expect(p.actions.lender).toContain("withdraw");
    expect(p.stake.withdrawableLovelace).toBe("5");
  });

  it("answers 404 not_found for an unknown id and 400 for a malformed one", async () => {
    const missing = await get(market(), `/api/positions/${id("99")}`);
    expect(missing.status).toBe(404);
    expect(errorSchema.parse(missing.body).error.code).toBe("not_found");
    for (const bad of ["abc", h("zz", 28), h("aa", 29), h("aa", 32)]) {
      const r = await get(market(), `/api/positions/${bad}`);
      expect(r.status).toBe(400);
    }
  });
});

describe("GET /api/positions/:id/stake (SM-S01, SM-S08)", () => {
  it("serves the account, rewards per epoch, withdrawals and the first paying epoch", async () => {
    const store = market();
    const row = store.getPosition(LOAN);
    const hash = row?.position.stake.scriptHash ?? "";
    store.putStakeAccount({
      positionId: LOAN,
      stakeHash: hash,
      rewardAddress: row?.position.stake.rewardAddress ?? "",
      registered: true,
      pool: "pool1abc",
      drep: "abstain",
      withdrawable: 3n,
      updatedAt: NOW,
    });
    store.putStakeRewards(hash, [
      { epoch: 7, lovelace: 0n },
      { epoch: 8, lovelace: 10n },
      { epoch: 9, lovelace: 20n },
    ]);
    store.addWithdrawal(hash, {
      txHash: h("0a", 32),
      slot: 9,
      time: NOW - 5,
      lovelace: 27n,
      treasuryLovelace: 3n,
    });
    const { status, body } = await get(store, `/api/positions/${LOAN}/stake`);
    expect(status).toBe(200);
    expect(stakeDetailSchema.parse(body)).toEqual({
      scriptHash: hash,
      rewardAddress: row?.position.stake.rewardAddress,
      registered: true,
      pool: "pool1abc",
      drep: "abstain",
      withdrawableLovelace: "3",
      earnedLovelace: "30",
      withdrawnLovelace: "27",
      perEpoch: [
        { epoch: 7, lovelace: "0" },
        { epoch: 8, lovelace: "10" },
        { epoch: 9, lovelace: "20" },
      ],
      withdrawals: [{ txHash: h("0a", 32), time: NOW - 5, lovelace: "27", treasuryLovelace: "3" }],
      firstRewardEpoch: 8,
    });
  });

  it("QA-4 earned is never below withdrawable plus withdrawn when the reward history lags", async () => {
    const store = market();
    const row = store.getPosition(LOAN);
    const hash = row?.position.stake.scriptHash ?? "";
    store.putStakeAccount({
      positionId: LOAN,
      stakeHash: hash,
      rewardAddress: row?.position.stake.rewardAddress ?? "",
      registered: true,
      pool: "pool1abc",
      drep: null,
      withdrawable: 17n,
      updatedAt: NOW,
    });
    // The history has only reached epoch 8 (10), the account already holds 17 and 5 went out.
    store.putStakeRewards(hash, [{ epoch: 8, lovelace: 10n }]);
    store.addWithdrawal(hash, {
      txHash: h("0b", 32),
      slot: 9,
      time: NOW - 5,
      lovelace: 5n,
      treasuryLovelace: 1n,
    });
    const s = stakeDetailSchema.parse((await get(store, `/api/positions/${LOAN}/stake`)).body);
    expect(s).toMatchObject({
      earnedLovelace: "22",
      withdrawableLovelace: "17",
      withdrawnLovelace: "5",
    });
  });

  it("answers zeros before the first refresh", async () => {
    const s = stakeDetailSchema.parse((await get(market(), `/api/positions/${OFFER}/stake`)).body);
    expect(s).toMatchObject({
      registered: true,
      earnedLovelace: "0",
      perEpoch: [],
      firstRewardEpoch: null,
    });
  });

  it("answers 404 for an unknown position", async () => {
    expect((await get(market(), `/api/positions/${id("99")}/stake`)).status).toBe(404);
  });
});

describe("GET /api/portfolio (UC9)", () => {
  it("lists what each address holds, matched by payment credential, with current flags", async () => {
    const store = market();
    // A borrower token of an earlier cycle (repaid) still held: listed, not current.
    store.addBorrowerToken(borrowerUnitOf(LOAN, 5), LOAN, 5, 1);
    store.setHolder(borrowerUnitOf(LOAN, 5), LOAN, "borrower", BORROWER, h("0b", 32));
    // The same payment key under another stake key still matches.
    const otherStake = baseAddress("21", "99");
    const { status, body } = await get(
      store,
      `/api/portfolio?address=${LENDER}&address=${otherStake}`,
    );
    expect(status).toBe(200);
    const r = portfolioSchema.parse(body);
    const mine = r.items.map((i) => [i.side, i.positionId, i.cycle, i.current, i.heldBy]);
    expect(mine).toEqual(
      expect.arrayContaining([
        ["lender", OFFER, null, true, LENDER],
        ["lender", LOAN, null, true, LENDER],
        ["borrower", LOAN, 0, true, otherStake],
        ["borrower", LOAN, 5, false, otherStake],
        ["borrower", DEFAULTED, 0, false, otherStake],
        // A lender token kept after Close: still listed, no longer current.
        ["lender", CANCELLED, null, false, LENDER],
      ]),
    );
    expect(r.items.filter((i) => i.side === "lender")).toHaveLength(7);
  });

  it("lists nothing for an address that holds nothing", async () => {
    const r = portfolioSchema.parse(
      (await get(market(), `/api/portfolio?address=${LENDER2}&address=${BORROWER2}`)).body,
    );
    expect(r.items).toEqual([]);
  });

  it.each([
    ["no address", ""],
    ["an empty address", "?address="],
    [
      "a reward address",
      `?address=stake_test1uzxpncx82vfkl5ml00ws44hzfdh64r22kr93e6s4rhnnf2qk5rmdl`,
    ],
    ["junk", "?address=hello"],
    ["more than 20", `?${Array.from({ length: 21 }, () => `address=${LENDER}`).join("&")}`],
  ])("refuses %s with 400", async (_label, q) => {
    const { status, body } = await get(market(), `/api/portfolio${q}`);
    expect(status).toBe(400);
    errorSchema.parse(body);
  });
});

describe("GET /api/pools and /api/stats", () => {
  it("serves the indexed pools", async () => {
    const store = market();
    store.putPools([{ id: "pool1xyz", hex: h("ab", 28), ticker: "DEV" }]);
    const r = poolsSchema.parse((await get(store, "/api/pools")).body);
    expect(r.pools).toEqual([{ id: "pool1xyz", hex: h("ab", 28), ticker: "DEV" }]);
  });

  it("lists the protocol's default pool first: the app delegates new offers to pools[0]", async () => {
    const store = market();
    store.putPools([
      { id: "pool1aaa", hex: h("aa", 28), ticker: "A" },
      { id: "pool1zzz", hex: h("cc", 28), ticker: "Z" },
    ]);
    const list = async (defaultPool: string | null) =>
      poolsSchema
        .parse((await getJson(makeApp({ store, defaultPool }).app, "/api/pools")).body)
        .pools.map((p) => p.id);
    expect(await list(null)).toEqual(["pool1aaa", "pool1zzz"]);
    expect(await list("pool1zzz")).toEqual(["pool1zzz", "pool1aaa"]);
    expect(await list(h("cc", 28))).toEqual(["pool1zzz", "pool1aaa"]);
    // an unknown default changes nothing
    expect(await list("pool1nope")).toEqual(["pool1aaa", "pool1zzz"]);
  });

  it("serves totals: offered principal of live offers, locked collateral, loan counts, treasury", async () => {
    const store = market();
    store.addEvent(LOAN, "repaid", at("0c"), 0, {});
    store.addWithdrawal(h("12", 28), {
      txHash: h("0d", 32),
      slot: 1,
      time: 1,
      lovelace: 10n,
      treasuryLovelace: 1n,
    });
    const r = statsSchema.parse((await get(store, "/api/stats")).body);
    expect(r).toEqual({
      offeredPrincipal: "600000000",
      lockedLovelace: "300000000",
      activeLoans: 2,
      repaidLoans: 1,
      defaultedLoans: 1,
      treasuryLovelace: "1",
      syncing: false,
    });
  });

  it("says when the index is still syncing", async () => {
    const r = statsSchema.parse(
      (await getJson(makeApp({ syncing: () => true }).app, "/api/stats")).body,
    );
    expect(r.syncing).toBe(true);
  });
});
