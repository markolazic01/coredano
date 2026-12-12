// The optional keeper (INTERFACES.md 4.2): withdraws rewards that anyone may withdraw
// (rewards_to = Some, SM-S07) once the balance reaches KEEPER_MIN_LOVELACE.
import { describe, expect, it } from "vitest";
import { Keeper } from "../src/keeper.js";
import { createLogger } from "../src/logger.js";
import { Store } from "../src/store.js";
import { PAYEE, activeDatum, endedDatum, h, id, offerDatum, position } from "./fakes.js";

const A = id("a1");
const B = id("b1");
const C = id("c1");

function setup(opts: { fail?: string } = {}) {
  const store = new Store();
  const at = { txHash: h("01", 32), slot: 1, time: 1 };
  const add = (pid: string, d: Parameters<typeof position>[1], withdrawable: bigint) => {
    const p = position(pid, d, { txHash: h("01", 32), outputIndex: 0 });
    store.upsertLive(p, at);
    store.putStakeAccount({
      positionId: pid,
      stakeHash: p.stake.scriptHash,
      rewardAddress: p.stake.rewardAddress,
      registered: true,
      pool: null,
      drep: null,
      withdrawable,
      updatedAt: 0,
    });
  };
  add(A, activeDatum({ rewardsTo: PAYEE }), 5_000_000n);
  add(B, activeDatum(), 9_000_000n); // rewards_to None: the lender's to withdraw.
  add(C, endedDatum("proceeds", { rewardsTo: PAYEE }), 1_000_000n); // under the minimum.
  let now = 0;
  const calls: string[] = [];
  const keeper = new Keeper({
    store,
    minLovelace: 2_000_000n,
    withdraw: (pid) => {
      calls.push(pid);
      return pid === opts.fail ? Promise.reject(new Error("busy")) : Promise.resolve(`tx-${pid}`);
    },
    now: () => now,
    cooldownMs: 60_000,
    logger: createLogger("silent"),
  });
  return { store, keeper, calls, advance: (ms: number) => (now += ms), add };
}

describe("Keeper", () => {
  it("SM-S07 withdraws only rewards_to = Some positions at or above the minimum", async () => {
    const { keeper, calls } = setup();
    expect(keeper.due()).toEqual([A]);
    expect(await keeper.runOnce()).toEqual({ submitted: [`tx-${A}`], failed: [] });
    expect(calls).toEqual([A]);
  });

  it("the minimum is inclusive, and a zero balance is never withdrawn", () => {
    const { keeper, add } = setup();
    add(id("d1"), offerDatum({ rewardsTo: PAYEE }), 2_000_000n);
    expect(keeper.due()).toEqual([A, id("d1")]);
    const zero = setup();
    const k = new Keeper({
      store: zero.store,
      minLovelace: 0n,
      withdraw: () => Promise.resolve(""),
      now: () => 0,
      cooldownMs: 0,
      logger: createLogger("silent"),
    });
    zero.add(id("e1"), activeDatum({ rewardsTo: PAYEE }), 0n);
    expect(k.due()).not.toContain(id("e1"));
  });

  it("waits a cooldown after a withdrawal, while the stake account catches up", async () => {
    const { keeper, calls, advance } = setup();
    await keeper.runOnce();
    advance(59_999);
    await keeper.runOnce();
    expect(calls).toEqual([A]);
    advance(1);
    await keeper.runOnce();
    expect(calls).toEqual([A, A]);
  });

  it("reports a failed withdrawal and retries it next run", async () => {
    const { keeper, calls } = setup({ fail: A });
    expect(await keeper.job()).toBe("empty");
    expect(await keeper.runOnce()).toEqual({ submitted: [], failed: [A] });
    expect(calls).toEqual([A, A]);
  });

  it("skips closed positions", () => {
    const { store, keeper } = setup();
    store.closePosition(A, { txHash: h("02", 32), slot: 2, time: 2 });
    expect(keeper.due()).toEqual([]);
  });
});
