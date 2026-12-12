// Stake accounts of positions (spec 4.2): balance, pool, DRep, rewards per epoch, withdrawals with
// their treasury share, and the pool and vote events of plain delegation transactions.
import { describe, expect, it } from "vitest";
import type { TxUtxos } from "../src/chain/types.js";
import { StakeSync, treasuryShareIn } from "../src/stake-sync.js";
import { Store } from "../src/store.js";
import { bytes, int } from "./cbor.js";
import {
  FakeChain,
  LENDER,
  TREASURY,
  deployment,
  h,
  id,
  offerDatum,
  plainOutput,
  position,
  stakeHashOf,
} from "./fakes.js";

const P = id("a1");
const POS = position(P, offerDatum(), { txHash: h("01", 32), outputIndex: 0 });
const STAKE = POS.stake.scriptHash;
const REWARD = POS.stake.rewardAddress;
const POOL = "pool1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
const at = (tx: string, slot = 5) => ({ txHash: h(tx, 32), slot, time: slot * 1000 });

function tagged(stakeHash: string | null, lovelace: number, address = TREASURY) {
  return {
    input: { txHash: h("ff", 32), outputIndex: 0 },
    ...plainOutput(address, [], stakeHash === null ? {} : { plutusData: bytes(stakeHash) }),
    output: {
      address,
      amount: [{ unit: "lovelace", quantity: String(lovelace) }],
      ...(stakeHash === null ? {} : { plutusData: bytes(stakeHash) }),
    },
  };
}

describe("treasuryShareIn (NP-13, INTERFACES.md 1.3)", () => {
  const tx = (...outputs: ReturnType<typeof tagged>[]): TxUtxos => ({ inputs: [], outputs });

  it("SM-S08 counts treasury outputs tagged with this stake hash", () => {
    expect(treasuryShareIn(tx(tagged(STAKE, 100), tagged(STAKE, 20)), TREASURY, STAKE)).toBe(120n);
  });

  it("NP-13 ignores untagged outputs, other positions' tags, other addresses, and non-bytes datums", () => {
    const notBytes = {
      ...tagged(STAKE, 7),
      output: { ...tagged(STAKE, 7).output, plutusData: int(1) },
    };
    const garbage = {
      ...tagged(STAKE, 9),
      output: { ...tagged(STAKE, 9).output, plutusData: "ff" },
    };
    expect(
      treasuryShareIn(
        tx(
          tagged(null, 50),
          tagged(stakeHashOf(id("b2")), 60),
          tagged(STAKE, 70, LENDER),
          notBytes,
          garbage,
        ),
        TREASURY,
        STAKE,
      ),
    ).toBe(0n);
  });
});

function setup() {
  const chain = new FakeChain();
  const store = new Store();
  store.upsertLive(POS, at("01"));
  const sync = new StakeSync({ chain, store, deployment: () => deployment, now: () => 42 });
  return { chain, store, sync };
}

describe("StakeSync", () => {
  it("SM-S01 stores the account, rewards per epoch, and a withdrawal with its treasury share", async () => {
    const { chain, store, sync } = setup();
    chain.accounts.set(REWARD, { registered: true, pool: POOL, drep: "abstain", withdrawable: 7n });
    chain.rewards.set(REWARD, [
      { epoch: 3, lovelace: 10n },
      { epoch: 4, lovelace: 12n },
    ]);
    chain.submit(h("0d", 32), [], [plainOutput(LENDER), { output: tagged(STAKE, 2).output }]);
    chain.withdrawals.set(REWARD, [{ txHash: h("0d", 32), lovelace: 20n }]);
    expect(await sync.refreshAll()).toBe("ok");
    expect(store.stakeAccount(P)).toEqual({
      positionId: P,
      stakeHash: STAKE,
      rewardAddress: REWARD,
      registered: true,
      pool: POOL,
      drep: "abstain",
      withdrawable: 7n,
      updatedAt: 42,
    });
    expect(store.stakeRewards(STAKE)).toEqual([
      { epoch: 3, lovelace: 10n },
      { epoch: 4, lovelace: 12n },
    ]);
    expect(store.withdrawals(STAKE)).toMatchObject([
      { txHash: h("0d", 32), lovelace: 20n, treasuryLovelace: 2n },
    ]);
    expect(store.events(P).map((e) => [e.type, e.detail])).toEqual([
      ["withdrawn", { lovelace: "20", treasuryLovelace: "2" }],
    ]);
  });

  it("records a withdrawal once, however often it runs", async () => {
    const { chain, store, sync } = setup();
    chain.submit(h("0d", 32), [], [plainOutput(LENDER)]);
    chain.withdrawals.set(REWARD, [{ txHash: h("0d", 32), lovelace: 20n }]);
    await sync.refreshAll();
    await sync.refreshAll();
    expect(store.withdrawals(STAKE)).toHaveLength(1);
    expect(store.events(P)).toHaveLength(1);
  });

  it("a zero withdrawal (Close of an empty account) is neither stored nor an event", async () => {
    const { chain, store, sync } = setup();
    chain.submit(h("0d", 32), [], [plainOutput(LENDER)]);
    chain.withdrawals.set(REWARD, [{ txHash: h("0d", 32), lovelace: 0n }]);
    await sync.refreshAll();
    expect(store.withdrawals(STAKE)).toEqual([]);
    expect(store.events(P)).toEqual([]);
  });

  it("SM-S02 / SM-S03 a plain delegation transaction is a `pool` or `vote` event", async () => {
    const { chain, store, sync } = setup();
    chain.submit(h("0e", 32), [], [plainOutput(LENDER)]);
    chain.submit(h("0f", 32), [], [plainOutput(LENDER)]);
    chain.poolChanges.set(REWARD, [{ txHash: h("0e", 32), target: POOL }]);
    chain.voteChanges.set(REWARD, [{ txHash: h("0f", 32), target: "no-confidence" }]);
    await sync.refreshAll();
    expect(store.events(P).map((e) => [e.type, e.detail])).toEqual([
      ["pool", { pool: POOL }],
      ["vote", { drep: "no-confidence" }],
    ]);
  });

  it("SM-C04 a delegation carried by a position transaction (Create) is not a second event", async () => {
    const { chain, store, sync } = setup();
    store.addEvent(P, "created", at("0e"), 0, {});
    chain.submit(h("0e", 32), [], [plainOutput(LENDER)]);
    chain.poolChanges.set(REWARD, [{ txHash: h("0e", 32), target: POOL }]);
    await sync.refreshAll();
    expect(store.events(P).map((e) => e.type)).toEqual(["created"]);
  });

  it("SM-C05 / SM-X03 registered from the position's life when the provider can't say", async () => {
    const { chain, store, sync } = setup();
    chain.accounts.set(REWARD, { registered: null, pool: null, drep: null, withdrawable: 0n });
    await sync.refreshAll();
    expect(store.stakeAccount(P)?.registered).toBe(true);
    store.closePosition(P, at("09", 9));
    await sync.refresh([P]);
    expect(store.stakeAccount(P)?.registered).toBe(false);
  });

  it("an unknown account is unregistered-by-life with nothing withdrawable", async () => {
    const { store, sync } = setup();
    await sync.refreshAll();
    expect(store.stakeAccount(P)).toMatchObject({
      registered: true,
      pool: null,
      drep: null,
      withdrawable: 0n,
    });
  });

  it("JOB-1 one account's failure is reported without skipping the others", async () => {
    const { chain, store, sync } = setup();
    const Q = id("b2");
    store.upsertLive(position(Q, offerDatum(), { txHash: h("02", 32), outputIndex: 0 }), at("02"));
    chain.withdrawals.set(REWARD, [{ txHash: h("99", 32), lovelace: 1n }]);
    await expect(sync.refreshAll()).rejects.toThrow(/stake refresh failed for a1a1/);
    expect(store.stakeAccount(Q)).not.toBeNull();
    expect(store.stakeAccount(P)).toBeNull();
  });

  it("does nothing without a deployment, and skips unknown ids", async () => {
    const { store } = setup();
    const idle = new StakeSync({
      chain: new FakeChain(),
      store,
      deployment: () => null,
      now: () => 0,
    });
    expect(await idle.refreshAll()).toBe("empty");
    const { sync } = setup();
    expect(await sync.refresh([id("ee")])).toBe("ok");
  });
});
