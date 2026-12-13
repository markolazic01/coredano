// UC9 with several position tokens per wallet: holders and the portfolio are kept per token
// (unit), never per UTxO or address, so moving one token never re-assigns the others.
import { describe, expect, it } from "vitest";
import type { Position } from "../src/domain.js";
import { HolderSync } from "../src/holders.js";
import { Indexer } from "../src/indexer.js";
import { IndexerStatus } from "../src/indexer-status.js";
import { createLogger } from "../src/logger.js";
import { Store } from "../src/store.js";
import { portfolioSchema } from "./contract.js";
import {
  BORROWER,
  BORROWER2,
  FakeChain,
  LENDER,
  LENDER2,
  activeDatum,
  borrowerUnitOf,
  deployment,
  endedDatum,
  h,
  id,
  lenderUnitOf,
  offerDatum,
  plainOutput,
  position,
} from "./fakes.js";
import { getJson, makeApp } from "./helpers.js";

const P = id("a1"); // an Active loan: LENDER holds both of its sides in one UTxO
const Q = id("a2"); // an Active loan: LENDER is its lender, BORROWER its borrower
const R = id("a3"); // an Offer: LENDER is its lender
const units = {
  pLender: lenderUnitOf(P),
  pBorrower: borrowerUnitOf(P, 1),
  qLender: lenderUnitOf(Q),
  qBorrower: borrowerUnitOf(Q, 1),
  rLender: lenderUnitOf(R),
};
const one = (unit: string) => ({ unit, quantity: "1" });
const WALLET_TX = h("10", 32);

/** LENDER's one UTxO holds four position tokens; BORROWER's holds Q's borrower token. */
function setup() {
  const chain = new FakeChain();
  const store = new Store();
  const t = { txHash: h("02", 32), slot: 2, time: 2000 };
  store.upsertLive(
    position(P, activeDatum({}, { cycle: 1 }), { txHash: h("03", 32), outputIndex: 0 }),
    t,
  );
  store.upsertLive(
    position(Q, activeDatum({}, { cycle: 1 }), { txHash: h("04", 32), outputIndex: 0 }),
    t,
  );
  store.upsertLive(position(R, offerDatum(), { txHash: h("05", 32), outputIndex: 0 }), t);
  for (const pid of [P, Q, R]) store.addEvent(pid, "created", t, 0, {});
  store.addBorrowerToken(units.pBorrower, P, 1, 2);
  store.addBorrowerToken(units.qBorrower, Q, 1, 2);
  chain.submit(
    WALLET_TX,
    [],
    [
      plainOutput(LENDER, [
        one(units.pLender),
        one(units.pBorrower),
        one(units.qLender),
        one(units.rLender),
      ]),
      plainOutput(BORROWER, [one(units.qBorrower)]),
    ],
  );
  for (const [unit, pid, side] of [
    [units.pLender, P, "lender"],
    [units.pBorrower, P, "borrower"],
    [units.qLender, Q, "lender"],
    [units.rLender, R, "lender"],
  ] as const) {
    store.setHolder(unit, pid, side, LENDER, WALLET_TX);
  }
  store.setHolder(units.qBorrower, Q, "borrower", BORROWER, WALLET_TX);
  chain.next();
  return { chain, store, sync: new HolderSync({ chain, store }) };
}

/** Sends `moved` from LENDER's UTxO to `to`, the rest back to LENDER (a plain wallet payment). */
function send(chain: FakeChain, txHash: string, moved: string[], to: string) {
  const all = [units.pLender, units.pBorrower, units.qLender, units.rLender];
  chain.submit(
    txHash,
    [{ txHash: WALLET_TX, outputIndex: 0 }],
    [
      plainOutput(to, moved.map(one)),
      plainOutput(LENDER, all.filter((u) => !moved.includes(u)).map(one)),
    ],
  );
}

const holderOf = (store: Store, unit: string) => store.holder(unit)?.address ?? null;
const portfolio = async (store: Store, ...addresses: string[]) =>
  portfolioSchema
    .parse(
      (
        await getJson(
          makeApp({ store }).app,
          `/api/portfolio?${addresses.map((a) => `address=${a}`).join("&")}`,
        )
      ).body,
    )
    .items.map((i) => `${i.side}:${i.positionId.slice(0, 4)}`);

describe("UC9 several position tokens in one wallet UTxO", () => {
  it("UC9 moving one lender token re-assigns only that token; the others keep their holder and get no event", async () => {
    const { chain, store, sync } = setup();
    send(chain, h("20", 32), [units.qLender], LENDER2);
    expect(await sync.refresh()).toBe("ok");
    expect(holderOf(store, units.qLender)).toBe(LENDER2);
    expect(holderOf(store, units.qBorrower)).toBe(BORROWER);
    for (const u of [units.pLender, units.pBorrower, units.rLender])
      expect(holderOf(store, u)).toBe(LENDER);
    expect(store.events(Q).map((e) => e.type)).toEqual(["created", "transferred"]);
    expect(store.events(P).map((e) => e.type)).toEqual(["created"]);
    expect(store.events(R).map((e) => e.type)).toEqual(["created"]);
    expect((await portfolio(store, LENDER)).sort()).toEqual(
      [`borrower:${P.slice(0, 4)}`, `lender:${P.slice(0, 4)}`, `lender:${R.slice(0, 4)}`].sort(),
    );
    expect(await portfolio(store, LENDER2)).toEqual([`lender:${Q.slice(0, 4)}`]);
    expect(await portfolio(store, BORROWER)).toEqual([`borrower:${Q.slice(0, 4)}`]);
  });

  it("UC9 moving one side of a loan whose both sides sit in one UTxO leaves the other side put", async () => {
    const { chain, store, sync } = setup();
    send(chain, h("21", 32), [units.pBorrower], BORROWER2);
    await sync.refresh();
    expect(holderOf(store, units.pBorrower)).toBe(BORROWER2);
    expect(holderOf(store, units.pLender)).toBe(LENDER);
    expect(store.events(P).at(-1)).toMatchObject({
      type: "transferred",
      detail: { side: "borrower", unit: units.pBorrower, from: LENDER, to: BORROWER2 },
    });
    expect(await portfolio(store, BORROWER2)).toEqual([`borrower:${P.slice(0, 4)}`]);
    expect(await portfolio(store, LENDER)).not.toContain(`borrower:${P.slice(0, 4)}`);
    expect(await portfolio(store, LENDER)).toContain(`lender:${P.slice(0, 4)}`);
  });

  it("UC9 moving two of four tokens in one payment re-assigns exactly those two", async () => {
    const { chain, store, sync } = setup();
    send(chain, h("22", 32), [units.pLender, units.rLender], LENDER2);
    await sync.refresh();
    expect([units.pLender, units.rLender].map((u) => holderOf(store, u))).toEqual([
      LENDER2,
      LENDER2,
    ]);
    expect([units.pBorrower, units.qLender].map((u) => holderOf(store, u))).toEqual([
      LENDER,
      LENDER,
    ]);
    expect(store.events(Q).map((e) => e.type)).toEqual(["created"]);
  });

  it("UC9 a refresh asked for one position leaves the other positions' moved tokens for their own refresh", async () => {
    const { chain, store, sync } = setup();
    send(chain, h("23", 32), [units.qLender, units.rLender], LENDER2);
    await sync.refresh([Q]);
    expect(holderOf(store, units.qLender)).toBe(LENDER2);
    expect(holderOf(store, units.rLender)).toBe(LENDER);
    await sync.refresh();
    expect(holderOf(store, units.rLender)).toBe(LENDER2);
  });
});

describe("UC9 the indexer touches only the acted-on position's tokens", () => {
  const Ix = { P: id("b1"), Q: id("b2") };
  const tx = (n: number) => h(n.toString(16).padStart(2, "0"), 32);

  function indexed() {
    const chain = new FakeChain();
    const store = new Store();
    const indexer = new Indexer({
      chain,
      store,
      deployment: () => deployment,
      decodePosition: chain.decoder,
      decodeSettings: null,
      logger: createLogger("silent"),
      status: new IndexerStatus(() => 0, 30_000),
      afterSync: () => Promise.resolve(),
    });
    const block = async (fn: () => void) => {
      chain.next();
      fn();
      await indexer.tick();
    };
    return { chain, store, block };
  }

  it("UC9 SM-R06 a Repay spending a UTxO with two borrower tokens burns one and leaves the other's holder", async () => {
    const { chain, store, block } = indexed();
    const live = new Map<string, Position>();
    const at = (k: string): Position => {
      const p = live.get(k);
      if (p === undefined) throw new Error(k);
      return p;
    };
    await block(() => {
      live.set("P", chain.create(Ix.P, offerDatum(), tx(1)));
      live.set("Q", chain.create(Ix.Q, offerDatum(), tx(2)));
    });
    // Both offers taken by BORROWER in one block; then the two borrower tokens share one UTxO.
    await block(() => {
      for (const [k, n] of [
        ["P", 3],
        ["Q", 4],
      ] as const) {
        const o = at(k);
        live.set(
          k,
          chain.step(o, activeDatum(o.datum.terms, { cycle: 0 }), tx(n), [
            plainOutput(BORROWER, [one(borrowerUnitOf(o.id, 0))]),
          ]),
        );
      }
    });
    await block(() =>
      chain.submit(
        tx(5),
        [
          chain.holding(borrowerUnitOf(Ix.P, 0)).input,
          chain.holding(borrowerUnitOf(Ix.Q, 0)).input,
        ],
        [plainOutput(BORROWER, [one(borrowerUnitOf(Ix.P, 0)), one(borrowerUnitOf(Ix.Q, 0))])],
      ),
    );
    await block(() => {
      chain.move(
        at("P"),
        endedDatum("proceeds"),
        tx(6),
        [plainOutput(BORROWER, [one(borrowerUnitOf(Ix.Q, 0))])],
        [chain.holding(borrowerUnitOf(Ix.P, 0)).input],
      );
    });
    expect(store.holder(borrowerUnitOf(Ix.P, 0))).toBeNull();
    expect(store.holder(borrowerUnitOf(Ix.Q, 0))?.address).toBe(BORROWER);
    expect(store.holder(lenderUnitOf(Ix.Q))?.address).toBe(LENDER);
    expect(store.events(Ix.Q).map((e) => e.type)).toEqual(["created", "taken"]);
    expect(store.trackedUnits().map((u) => u.unit)).toContain(borrowerUnitOf(Ix.Q, 0));
    expect(store.trackedUnits().map((u) => u.unit)).not.toContain(borrowerUnitOf(Ix.P, 0));
  });
});
