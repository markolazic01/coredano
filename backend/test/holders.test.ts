// Who holds each side's token (UC9): plain transfers between position transactions.
import { describe, expect, it } from "vitest";
import { HolderSync } from "../src/holders.js";
import { Store } from "../src/store.js";
import {
  BORROWER,
  BORROWER2,
  FakeChain,
  LENDER,
  LENDER2,
  activeDatum,
  borrowerUnitOf,
  h,
  id,
  lenderUnitOf,
  plainOutput,
  position,
} from "./fakes.js";

const P = id("a1");
const LU = lenderUnitOf(P);
const BU = borrowerUnitOf(P, 2);

function setup() {
  const chain = new FakeChain();
  const store = new Store();
  // An Active position of cycle 2 whose tokens were last moved by the Take (tx 02).
  const p = position(P, activeDatum({}, { cycle: 2 }), { txHash: h("02", 32), outputIndex: 0 });
  store.upsertLive(p, { txHash: h("02", 32), slot: 2, time: 2000 });
  store.addEvent(P, "taken", { txHash: h("02", 32), slot: 2, time: 2000 }, 2, {});
  store.addBorrowerToken(BU, P, 2, 2);
  store.setHolder(LU, P, "lender", LENDER, h("01", 32));
  store.setHolder(BU, P, "borrower", BORROWER, h("02", 32));
  chain.submit(h("01", 32), [], [plainOutput(LENDER, [{ unit: LU, quantity: "1" }])]);
  chain.submit(h("02", 32), [], [plainOutput(BORROWER, [{ unit: BU, quantity: "1" }])]);
  // Later transactions land in later blocks than the Take.
  chain.next();
  return { chain, store, sync: new HolderSync({ chain, store }) };
}

describe("HolderSync (UC9)", () => {
  it("UC9 a sold borrower token: new holder, a `transferred` event with side, cycle and both ends", async () => {
    const { chain, store, sync } = setup();
    chain.next();
    chain.submit(
      h("05", 32),
      [{ txHash: h("02", 32), outputIndex: 0 }],
      [plainOutput(BORROWER2, [{ unit: BU, quantity: "1" }])],
    );
    expect(await sync.refresh()).toBe("ok");
    expect(store.holder(BU)).toMatchObject({ address: BORROWER2, txHash: h("05", 32) });
    const e = store.events(P).at(-1);
    expect(e).toMatchObject({ type: "transferred", txHash: h("05", 32), cycle: 2 });
    expect(e?.detail).toEqual({ side: "borrower", unit: BU, from: BORROWER, to: BORROWER2 });
  });

  it("UC9 a sold lender token is a lender-side transfer at the position's cycle", async () => {
    const { chain, store, sync } = setup();
    chain.submit(
      h("06", 32),
      [{ txHash: h("01", 32), outputIndex: 0 }],
      [plainOutput(LENDER2, [{ unit: LU, quantity: "1" }])],
    );
    await sync.refresh([P]);
    expect(store.holder(LU)?.address).toBe(LENDER2);
    expect(store.events(P).at(-1)).toMatchObject({
      type: "transferred",
      cycle: 2,
      detail: { side: "lender" },
    });
  });

  it("no event when the holder did not change", async () => {
    const { store, sync } = setup();
    await sync.refresh();
    expect(store.events(P).map((e) => e.type)).toEqual(["taken"]);
  });

  it("no `transferred` when a position transaction moved the token (it has its own event)", async () => {
    const { chain, store, sync } = setup();
    store.setHolder(BU, P, "borrower", BORROWER2, h("02", 32));
    chain.submit(
      h("07", 32),
      [{ txHash: h("02", 32), outputIndex: 0 }],
      [plainOutput(BORROWER, [{ unit: BU, quantity: "1" }])],
    );
    store.addEvent(P, "payouts", { txHash: h("07", 32), slot: 3, time: 3000 }, 2, {});
    await sync.refresh();
    expect(store.holder(BU)?.address).toBe(BORROWER);
    expect(store.events(P).map((e) => e.type)).toEqual(["taken", "payouts"]);
  });

  it("a burned token has no holder, and no event", async () => {
    const { chain, store, sync } = setup();
    chain.submit(h("08", 32), [{ txHash: h("02", 32), outputIndex: 0 }], [plainOutput(BORROWER)]);
    await sync.refresh();
    expect(store.holder(BU)).toBeNull();
    expect(store.events(P).map((e) => e.type)).toEqual(["taken"]);
  });

  it("a token split over two addresses (a forged policy) is trusted to nobody", async () => {
    const { chain, store, sync } = setup();
    chain.submit(h("09", 32), [], [plainOutput(LENDER2, [{ unit: BU, quantity: "1" }])]);
    await sync.refresh();
    expect(store.holder(BU)).toBeNull();
  });

  it("only refreshes the positions asked for", async () => {
    const { chain, store, sync } = setup();
    chain.submit(
      h("06", 32),
      [{ txHash: h("01", 32), outputIndex: 0 }],
      [plainOutput(LENDER2, [{ unit: LU, quantity: "1" }])],
    );
    await sync.refresh([id("ee")]);
    expect(store.holder(LU)?.address).toBe(LENDER);
  });

  it("JOB-1 reports a unit whose transaction it cannot read", async () => {
    const { chain, sync } = setup();
    chain.live.set("x#0", {
      input: { txHash: h("98", 32), outputIndex: 0 },
      output: { address: BORROWER2, amount: [{ unit: BU, quantity: "1" }] },
    });
    chain.live.delete(`${h("02", 32)}#0`);
    await expect(sync.refresh()).rejects.toThrow(/holder refresh failed/);
  });
});
