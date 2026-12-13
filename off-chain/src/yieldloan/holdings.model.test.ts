// NP-20: a wallet holding several position tokens (both sides, many loans, several in one UTxO)
// acts on one of them; every other token stays where it was. Each built transaction is also
// judged by the compiled scripts (MeshJS OfflineEvaluator), as in validator.model.test.ts.
import { OfflineEvaluator, type UTxO } from "@meshsdk/core";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { claimFrom, repayWindow } from "./time.js";
import type { BuiltTx } from "./tx/common.js";
import {
  buildClaimDefault,
  buildClose,
  buildCreate,
  buildGiveNotice,
  buildRepay,
  buildSetPayouts,
  buildTake,
} from "./tx/position.js";
import { buildDelegateVote, buildWithdrawRewards } from "./tx/stake.js";
import { buildTransfer } from "./tx/transfer.js";
import type { Ctx } from "./types.js";
import type { Account } from "./test/chain.js";
import { addresses, deployment, network, POOL, terms } from "./test/fixtures.js";
import { Scenario, type Party } from "./test/scenario.js";

const policy = deployment.loan.policyId;
const isSideToken = (unit: string) =>
  unit.startsWith(policy) && (unit.startsWith(policy + "01") || unit.startsWith(policy + "02"));

/** Every lender / borrower token on the chain, with the address holding it. */
function holders(s: Scenario): Map<string, string> {
  const out = new Map<string, string>();
  for (const u of s.chain.live.values()) {
    for (const a of u.output.amount) {
      if (!isSideToken(a.unit)) continue;
      expect(a.quantity, `${a.unit} is not unique`).toBe("1");
      expect(out.has(a.unit), `${a.unit} sits in two UTxOs`).toBe(false);
      out.set(a.unit, u.output.address);
    }
  }
  return out;
}

/** Regroup the position tokens of `address` into `buckets.length` UTxOs (several per UTxO). */
function regroup(s: Scenario, address: string, buckets: number[]): void {
  const mine = s.chain
    .utxosAt(address)
    .filter((u) => u.output.amount.some((a) => isSideToken(a.unit)));
  const total = new Map<string, bigint>();
  for (const u of mine) {
    s.chain.live.delete(`${u.input.txHash}#${String(u.input.outputIndex)}`);
    for (const a of u.output.amount)
      total.set(a.unit, (total.get(a.unit) ?? 0n) + BigInt(a.quantity));
  }
  const tokens = [...total.keys()].filter(isSideToken);
  const groups = new Map<number, Record<string, bigint>>();
  tokens.forEach((unit, i) => {
    const b = buckets[i % buckets.length] ?? 0;
    const g = groups.get(b) ?? { lovelace: 2_000_000n };
    g[unit] = 1n;
    groups.set(b, g);
    total.delete(unit);
  });
  // The rest (ADA, principal) rides with the first group, so tokens share a UTxO with funds too.
  const first = [...groups.values()][0];
  if (first !== undefined) {
    for (const [unit, q] of total) first[unit] = (first[unit] ?? 0n) + q;
  }
  for (const g of groups.values()) s.chain.fund(address, g);
}

interface World {
  s: Scenario;
  ids: { offer: string; l1: string; renew: string; x1: string; self: string };
}

/**
 * The lender wallet holds: the lender tokens of an Offer, a PayBack loan, a Renewable loan and a
 * loan it also borrowed (both sides of one loan), plus the borrower token of a loan it took from
 * the borrower wallet. The borrower wallet holds two borrower tokens and one lender token.
 */
async function world(): Promise<World> {
  const s = new Scenario();
  s.chain.fund(addresses.lender, { lovelace: 3_000_000_000n });
  s.chain.fund(addresses.borrower, { lovelace: 1_000_000_000n });
  const offer = await s.create();
  const l1 = await s.create();
  await s.take(l1);
  const renew = await s.create({ end: { kind: "renewable" } });
  await s.take(renew);
  const x1 = await s.create({}, { by: "borrower" });
  await s.take(x1, { by: "lender" });
  const self = await s.create();
  await s.take(self, { by: "lender" });
  return { s, ids: { offer, l1, renew, x1, self } };
}

interface Expect {
  burned?: string;
  moved?: [string, string];
  minted?: number;
  /** Where the minted token goes; the actor when left out. */
  mintedTo?: string;
}
interface Act {
  name: string;
  by: Party;
  phase: "now" | "repay" | "claim";
  scripts: boolean;
  build: (w: World, ctx: Ctx) => Promise<BuiltTx>;
  expect: (w: World) => Promise<Expect>;
}

const unitsOf = async (w: World, id: string) => (await w.s.position(id)).units;

const ACTS: Act[] = [
  {
    name: "close the Offer",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) => buildClose(ctx, { ...w.s.wallet("lender"), positionId: w.ids.offer }),
    expect: async (w) => ({ burned: (await unitsOf(w, w.ids.offer)).lender }),
  },
  {
    name: "close the Offer to another address",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildClose(ctx, { ...w.s.wallet("lender"), positionId: w.ids.offer, to: addresses.other }),
    expect: async (w) => ({ burned: (await unitsOf(w, w.ids.offer)).lender }),
  },
  {
    name: "take the Offer with a wallet full of tokens",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) => buildTake(ctx, { ...w.s.wallet("lender"), positionId: w.ids.offer }),
    expect: () => Promise.resolve({ minted: 1 }),
  },
  {
    name: "create another offer",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildCreate(ctx, {
        ...w.s.wallet("lender"),
        terms,
        expiresAt: w.s.now + 600_000,
        pool: POOL,
      }),
    expect: () => Promise.resolve({ minted: 1 }),
  },
  {
    name: "take the Offer, the borrower token to another address",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildTake(ctx, {
        ...w.s.wallet("lender"),
        positionId: w.ids.offer,
        borrowerTokenTo: addresses.other,
      }),
    expect: () => Promise.resolve({ minted: 1, mintedTo: addresses.other }),
  },
  {
    name: "create another offer, the lender token to another address",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildCreate(ctx, {
        ...w.s.wallet("lender"),
        terms,
        expiresAt: w.s.now + 600_000,
        pool: POOL,
        lenderTokenTo: addresses.other,
      }),
    expect: () => Promise.resolve({ minted: 1, mintedTo: addresses.other }),
  },
  {
    name: "withdraw rewards to another address",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) => {
      w.s.reward(w.ids.l1, 3_000_000n);
      return buildWithdrawRewards(ctx, {
        ...w.s.wallet("lender"),
        positionId: w.ids.l1,
        to: addresses.other,
      });
    },
    expect: () => Promise.resolve({}),
  },
  {
    name: "set payouts",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildSetPayouts(ctx, {
        ...w.s.wallet("lender"),
        positionId: w.ids.l1,
        rewardsTo: addresses.keeper,
        proceedsTo: null,
      }),
    expect: () => Promise.resolve({}),
  },
  {
    name: "give notice as lender",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildGiveNotice(ctx, { ...w.s.wallet("lender"), positionId: w.ids.renew, as: "lender" }),
    expect: () => Promise.resolve({}),
  },
  {
    name: "give notice as borrower",
    by: "borrower",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildGiveNotice(ctx, { ...w.s.wallet("borrower"), positionId: w.ids.renew, as: "borrower" }),
    expect: () => Promise.resolve({}),
  },
  {
    name: "vote as borrower",
    by: "borrower",
    phase: "now",
    scripts: true,
    build: (w, ctx) =>
      buildDelegateVote(ctx, {
        ...w.s.wallet("borrower"),
        positionId: w.ids.l1,
        drep: { alwaysAbstain: null },
      }),
    expect: () => Promise.resolve({}),
  },
  {
    name: "withdraw rewards as lender",
    by: "lender",
    phase: "now",
    scripts: true,
    build: (w, ctx) => {
      w.s.reward(w.ids.l1, 3_000_000n);
      return buildWithdrawRewards(ctx, { ...w.s.wallet("lender"), positionId: w.ids.l1 });
    },
    expect: () => Promise.resolve({}),
  },
  ...(["l1", "x1", "self", "renew"] as const).flatMap((k) =>
    (["lender", "borrower"] as const).map((side): Act => ({
      name: `transfer the ${side} token of ${k}`,
      by: "lender",
      phase: "now",
      scripts: false,
      build: async (w, ctx) => {
        const units = await unitsOf(w, w.ids[k]);
        const unit = side === "lender" ? units.lender : units.borrower;
        const wallet = holders(w.s).get(unit ?? "") === addresses.lender ? "lender" : "borrower";
        return buildTransfer(ctx, {
          ...w.s.wallet(wallet),
          unit: unit ?? "",
          to: addresses.other,
        });
      },
      expect: async (w) => {
        const units = await unitsOf(w, w.ids[k]);
        return {
          moved: [(side === "lender" ? units.lender : units.borrower) ?? "", addresses.other],
        };
      },
    })),
  ),
  {
    name: "repay a loan the wallet borrowed from someone else",
    by: "lender",
    phase: "repay",
    scripts: true,
    build: (w, ctx) => buildRepay(ctx, { ...w.s.wallet("lender"), positionId: w.ids.x1 }),
    expect: async (w) => ({ burned: (await unitsOf(w, w.ids.x1)).borrower ?? "" }),
  },
  {
    name: "repay a loan the wallet holds both sides of",
    by: "lender",
    phase: "repay",
    scripts: true,
    build: (w, ctx) => buildRepay(ctx, { ...w.s.wallet("lender"), positionId: w.ids.self }),
    expect: async (w) => ({ burned: (await unitsOf(w, w.ids.self)).borrower ?? "" }),
  },
  {
    name: "repay with the collateral to another address",
    by: "borrower",
    phase: "repay",
    scripts: true,
    build: (w, ctx) =>
      buildRepay(ctx, {
        ...w.s.wallet("borrower"),
        positionId: w.ids.l1,
        collateralTo: addresses.other,
      }),
    expect: async (w) => ({ burned: (await unitsOf(w, w.ids.l1)).borrower ?? "" }),
  },
  {
    name: "claim a default",
    by: "lender",
    phase: "claim",
    scripts: true,
    build: (w, ctx) => buildClaimDefault(ctx, { ...w.s.wallet("lender"), positionId: w.ids.l1 }),
    expect: () => Promise.resolve({}),
  },
];

describe("NP-20 several position tokens in one wallet: acting on one leaves the others", () => {
  let w: World;
  let snapshot: { live: Map<string, UTxO>; accounts: Map<string, Account>; now: number };

  beforeAll(async () => {
    w = await world();
    snapshot = {
      live: new Map(w.s.chain.live),
      accounts: structuredClone(w.s.chain.accounts),
      now: w.s.chain.now,
    };
  }, 60_000);

  const restore = () => {
    w.s.chain.live.clear();
    for (const [k, v] of snapshot.live) w.s.chain.live.set(k, v);
    w.s.chain.accounts.clear();
    for (const [k, v] of structuredClone(snapshot.accounts)) w.s.chain.accounts.set(k, v);
    w.s.chain.now = snapshot.now;
  };

  async function enter(phase: Act["phase"]): Promise<void> {
    if (phase === "now") return;
    const d = (await w.s.position(w.ids.l1)).datum;
    const at =
      phase === "repay" ? (repayWindow(d)?.from ?? 0) + 1_000 : (claimFrom(d) ?? 0) + 1_000;
    w.s.at(at);
  }

  async function run(act: Act, lenderBuckets: number[], borrowerBuckets: number[]): Promise<void> {
    restore();
    await enter(act.phase);
    regroup(w.s, addresses.lender, lenderBuckets);
    regroup(w.s, addresses.borrower, borrowerBuckets);
    const before = holders(w.s);
    expect(before.size).toBe(9);
    const want = await act.expect(w);
    const tx = await act.build(w, w.s.ctx);
    if (act.scripts) {
      const evaluator = new OfflineEvaluator(w.s.chain.fetcher(), "preview", network.slotConfig);
      await expect(
        evaluator.evaluateTx(tx.cbor),
        `${act.name}: the scripts refuse`,
      ).resolves.toBeDefined();
    }
    w.s.chain.apply(tx);
    const after = holders(w.s);
    const actor = addresses[act.by];
    for (const [unit, address] of before) {
      if (unit === want.burned)
        expect(after.has(unit), `${act.name}: ${unit} not burned`).toBe(false);
      else if (unit === want.moved?.[0])
        expect(after.get(unit), `${act.name}: ${unit}`).toBe(want.moved[1]);
      else
        expect(after.get(unit), `${act.name} moved or burned the untouched ${unit}`).toBe(address);
    }
    const fresh = [...after].filter(([unit]) => !before.has(unit));
    expect(fresh.length, `${act.name}: minted ${String(fresh.length)}`).toBe(want.minted ?? 0);
    for (const [, address] of fresh) expect(address).toBe(want.mintedTo ?? actor);
  }

  for (const act of ACTS) {
    it(`NP-20 ${act.name}: one UTxO per token, then all tokens in one UTxO`, async () => {
      await run(act, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [0, 1, 2]);
      await run(act, [0], [0]);
    }, 60_000);
  }

  it("NP-20 any action over any grouping of the tokens into UTxOs", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat(ACTS.length - 1),
        fc.array(fc.nat(3), { minLength: 1, maxLength: 7 }),
        fc.array(fc.nat(2), { minLength: 1, maxLength: 4 }),
        async (pick, lb, bb) => {
          const act = ACTS[pick];
          if (act !== undefined) await run(act, lb, bb);
        },
      ),
      { numRuns: 25, seed: 20 },
    );
  }, 120_000);
});
