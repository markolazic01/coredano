// The v1 indexer against a fake ledger: every transition it can see (UC1-UC9), history it
// missed between polls, forged UTxOs, rollbacks and resets.
import { describe, expect, it } from "vitest";
import type { ChainUtxo } from "../src/chain/types.js";
import { priceUnit, settingsUnit } from "../src/deployment.js";
import type { Position, ProtocolSettings } from "../src/domain.js";
import { Indexer, MAX_HOPS } from "../src/indexer.js";
import { IndexerStatus } from "../src/indexer-status.js";
import { createLogger } from "../src/logger.js";
import { Store } from "../src/store.js";
import { priceDatum, priceRecord } from "./cbor.js";
import {
  BORROWER,
  BORROWER2,
  FakeChain,
  LENDER,
  LENDER2,
  PAYEE,
  activeDatum,
  borrowerUnitOf,
  deployment,
  endedDatum,
  h,
  id,
  keepLending,
  lenderUnitOf,
  offerDatum,
  plainOutput,
  position,
  settings,
  stateUnitOf,
} from "./fakes.js";

const logger = createLogger("silent");
const P = id("a1");
const tx = (n: number) => h(n.toString(16).padStart(2, "0"), 32);

function setup(overrides: { decodeSettings?: boolean } = {}) {
  const chain = new FakeChain();
  const store = new Store();
  const status = new IndexerStatus(() => 0, 30_000);
  const changedCalls: string[][] = [];
  const decodeSettings = (u: ChainUtxo): ProtocolSettings | null =>
    u.output.amount.some((a) => a.unit === settingsUnit(deployment)) ? settings : null;
  const indexer = new Indexer({
    chain,
    store,
    deployment: () => deployment,
    decodePosition: chain.decoder,
    decodeSettings: overrides.decodeSettings === false ? null : decodeSettings,
    logger,
    status,
    afterSync: (ids) => {
      changedCalls.push(ids);
      return Promise.resolve();
    },
  });
  return { chain, store, status, indexer, changedCalls };
}

type Env = ReturnType<typeof setup>;

/** Puts a block with `fn`'s transactions on the chain, then syncs. */
async function block(env: Env, fn: () => void = () => undefined) {
  env.chain.next();
  fn();
  return env.indexer.tick();
}

const types = (env: Env, pid = P) => env.store.events(pid).map((e) => e.type);
const lenderToken = (chain: FakeChain, pid = P) => chain.holding(lenderUnitOf(pid)).input;
/** The lender token back to its holder, as a lender-signed transaction returns it. */
const lenderBack = (to = LENDER, pid = P) =>
  plainOutput(to, [{ unit: lenderUnitOf(pid), quantity: "1" }]);
const borrowerToken = (chain: FakeChain, pid = P, cycle = 0) =>
  chain.holding(borrowerUnitOf(pid, cycle)).input;

/** Take: the Offer becomes Active; the borrower token and principal go to `to`. */
function take(
  chain: FakeChain,
  offer: Position,
  t: number,
  to = BORROWER,
  d = activeDatum(offer.datum.terms, { cycle: offer.datum.cycle }),
) {
  const next = chain.move(offer, d, tx(t), [
    plainOutput(to, [{ unit: borrowerUnitOf(offer.id, offer.datum.cycle), quantity: "1" }]),
  ]);
  if (next === null) throw new Error("take");
  return next;
}

describe("Indexer: one transition per block (UC1-UC8)", () => {
  it("UC1 SM-C01 Create: an Offer row, a `created` event, the lender token's holder", async () => {
    const env = setup();
    const result = await block(env, () => env.chain.create(P, offerDatum(), tx(1)));
    expect(result.changed).toEqual([P]);
    const row = env.store.getPosition(P);
    expect(row?.state).toBe("offer");
    expect(row?.position.utxo).toEqual({ txHash: tx(1), outputIndex: 0 });
    expect(types(env)).toEqual(["created"]);
    expect(env.store.holder(lenderUnitOf(P))?.address).toBe(LENDER);
    expect(env.changedCalls).toEqual([[P]]);
  });

  it("UC2 SM-T06 Take: Active, `taken`, the borrower token recorded with its cycle and holder", async () => {
    const env = setup();
    let offer!: Position;
    await block(env, () => (offer = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => take(env.chain, offer, 2));
    expect(env.store.getPosition(P)?.state).toBe("active");
    expect(types(env)).toEqual(["created", "taken"]);
    expect(env.store.borrowerToken(borrowerUnitOf(P, 0))).toEqual({
      unit: borrowerUnitOf(P, 0),
      positionId: P,
      cycle: 0,
    });
    expect(env.store.holder(borrowerUnitOf(P, 0))?.address).toBe(BORROWER);
    expect(env.store.holder(lenderUnitOf(P))?.address).toBe(LENDER);
  });

  it("UC4 SM-R06 Repay: Ended(Proceeds), `repaid`, the borrower token burned and no longer held", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => (p = take(env.chain, p, 2)));
    await block(env, () => {
      env.chain.move(
        p,
        endedDatum("proceeds"),
        tx(3),
        [plainOutput(BORROWER)],
        [borrowerToken(env.chain)],
      );
    });
    expect(env.store.getPosition(P)?.state).toBe("ended");
    expect(types(env)).toEqual(["created", "taken", "repaid"]);
    expect(env.store.holder(borrowerUnitOf(P, 0))).toBeNull();
    expect(env.store.trackedUnits().map((u) => u.side)).toEqual(["lender"]);
  });

  it("UC5 SM-R04 KeepLending: `reposted` to an Offer of cycle 1; the next Take mints cycle 1's token", async () => {
    const env = setup();
    const t = { end: keepLending(9_000_000_000_000) };
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(t), tx(1))));
    await block(env, () => (p = take(env.chain, p, 2)));
    await block(env, () => {
      p = env.chain.step(
        p,
        offerDatum(t, 1, 9_000_000_000_000),
        tx(3),
        [],
        [borrowerToken(env.chain)],
      );
    });
    expect(env.store.getPosition(P)?.state).toBe("offer");
    expect(env.store.getPosition(P)?.position.datum.cycle).toBe(1);
    await block(env, () => (p = take(env.chain, p, 4, BORROWER2)));
    expect(types(env)).toEqual(["created", "taken", "reposted", "taken"]);
    const events = env.store.events(P);
    expect(events.map((e) => e.cycle)).toEqual([0, 0, 0, 1]);
    expect(env.store.borrowerToken(borrowerUnitOf(P, 1))?.cycle).toBe(1);
    expect(env.store.holder(borrowerUnitOf(P, 1))?.address).toBe(BORROWER2);
    // EC-12: cycle 0's token was burned by the repay; only cycle 1's is followed.
    expect(
      env.store
        .trackedUnits()
        .filter((u) => u.side === "borrower")
        .map((u) => u.unit),
    ).toEqual([borrowerUnitOf(P, 1)]);
  });

  it("UC7 SM-D02 Default: Ended(Collateral), `claimed`; the borrower token stays, orphaned and followed", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => (p = take(env.chain, p, 2)));
    await block(env, () => {
      env.chain.move(p, endedDatum("collateral"), tx(3), [lenderBack()], [lenderToken(env.chain)]);
    });
    expect(types(env)).toEqual(["created", "taken", "claimed"]);
    expect(env.store.holder(borrowerUnitOf(P, 0))?.address).toBe(BORROWER);
    expect(env.store.trackedUnits().map((u) => u.unit)).toContain(borrowerUnitOf(P, 0));
  });

  it("SM-D03 Default with proceeds_to Some: Ended(Nothing) after due + grace is `claimed`", async () => {
    const env = setup();
    let p!: Position;
    const t = { proceedsTo: PAYEE };
    await block(env, () => (p = env.chain.create(P, offerDatum(t), tx(1))));
    // due = 1_000_000 + 30 min; the claim block is far later.
    await block(env, () => (p = take(env.chain, p, 2, BORROWER, activeDatum(t))));
    env.chain.next(1_000_000 + 30 * 60_000 + 60_000);
    await block(env, () => {
      env.chain.move(p, endedDatum("nothing", t), tx(3), [plainOutput(PAYEE)]);
    });
    expect(types(env)).toEqual(["created", "taken", "claimed"]);
  });

  it("UC6 SM-N03 GiveNotice: `notice` with the due date", async () => {
    const env = setup();
    const t = { end: { kind: "renewable" as const } };
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(t), tx(1))));
    await block(env, () => (p = take(env.chain, p, 2, BORROWER, activeDatum(t))));
    const running = p.datum;
    if (running.state !== "active") throw new Error("not active");
    await block(env, () => {
      env.chain.move(
        p,
        { ...running, due: 99_000_000 },
        tx(3),
        [lenderBack()],
        [lenderToken(env.chain)],
      );
    });
    expect(types(env)).toEqual(["created", "taken", "notice"]);
    expect(env.store.events(P).at(-1)?.detail).toEqual({ due: 99_000_000 });
  });

  it("SM-P02 SetPayouts: `payouts` with the new addresses", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => {
      env.chain.move(
        p,
        offerDatum({ rewardsTo: PAYEE }),
        tx(2),
        [lenderBack()],
        [lenderToken(env.chain)],
      );
    });
    expect(types(env)).toEqual(["created", "payouts"]);
    expect(env.store.events(P).at(-1)?.detail).toEqual({ rewardsTo: PAYEE, proceedsTo: null });
    expect(env.store.holder(lenderUnitOf(P))?.address).toBe(LENDER);
  });

  it("UC8 SM-X02 Close: `closed`, the row kept with its last state, the lender token gone", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    const result = await block(env, () => {
      env.chain.move(p, null, tx(2), [plainOutput(LENDER)], [lenderToken(env.chain)]);
    });
    expect(result.changed).toEqual([P]);
    const row = env.store.getPosition(P);
    expect(row?.state).toBe("closed");
    expect(row?.position.datum.state).toBe("offer");
    expect(row?.closedAt).not.toBeNull();
    expect(types(env)).toEqual(["created", "closed"]);
    expect(env.store.holder(lenderUnitOf(P))).toBeNull();
    expect(env.store.openPositions()).toEqual([]);
  });

  it("UC9 a lender token returned to another address in a position transaction moves the holder", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => {
      env.chain.move(
        p,
        offerDatum({ rewardsTo: PAYEE }),
        tx(2),
        [plainOutput(LENDER2, [{ unit: lenderUnitOf(P), quantity: "1" }])],
        [lenderToken(env.chain)],
      );
    });
    expect(env.store.holder(lenderUnitOf(P))?.address).toBe(LENDER2);
  });

  it("does nothing when the tip has not moved", async () => {
    const env = setup();
    await block(env, () => env.chain.create(P, offerDatum(), tx(1)));
    expect(await env.indexer.syncOnce()).toMatchObject({ scanned: false, changed: [] });
  });
});

describe("Indexer: history missed between polls", () => {
  it("walks back through every transaction: Create, Take, repost, Take in one block", async () => {
    const env = setup();
    const t = { end: keepLending(9_000_000_000_000) };
    await block(env, () => {
      let p = env.chain.create(P, offerDatum(t), tx(1));
      p = take(env.chain, p, 2);
      p = env.chain.step(
        p,
        offerDatum(t, 1, 9_000_000_000_000),
        tx(3),
        [],
        [borrowerToken(env.chain)],
      );
      take(env.chain, p, 4, BORROWER2);
    });
    expect(env.store.events(P).map((e) => [e.type, e.txHash])).toEqual([
      ["created", tx(1)],
      ["taken", tx(2)],
      ["reposted", tx(3)],
      ["taken", tx(4)],
    ]);
    expect(env.store.getPosition(P)?.state).toBe("active");
    expect(env.store.borrowerToken(borrowerUnitOf(P, 0))?.cycle).toBe(0);
    expect(env.store.holder(borrowerUnitOf(P, 0))).toBeNull();
    expect(env.store.holder(borrowerUnitOf(P, 1))?.address).toBe(BORROWER2);
  });

  it("walks back only to the stored UTxO, not to the Create again", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => {
      p = take(env.chain, p, 2);
      env.chain.move(p, endedDatum("proceeds"), tx(3), [], [borrowerToken(env.chain)]);
    });
    expect(types(env)).toEqual(["created", "taken", "repaid"]);
  });

  it("walks forward from a stored position that left: SetPayouts then Close in one block", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => {
      const q = env.chain.step(
        p,
        offerDatum({ rewardsTo: PAYEE }),
        tx(2),
        [lenderBack()],
        [lenderToken(env.chain)],
      );
      env.chain.move(q, null, tx(3), [], [lenderToken(env.chain)]);
    });
    expect(types(env)).toEqual(["created", "payouts", "closed"]);
    expect(env.store.getPosition(P)?.state).toBe("closed");
    expect(env.store.getPosition(P)?.position.datum.terms.rewardsTo).toBe(PAYEE);
  });

  it("IDX-3 waits for a spender it cannot see yet, then records it", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    env.chain.lagging.add(`${tx(1)}#0`);
    const first = await block(env, () => {
      env.chain.move(p, null, tx(2), [], [lenderToken(env.chain)]);
    });
    expect(first.changed).toEqual([]);
    expect(env.store.getPosition(P)?.state).toBe("offer");
    env.chain.lagging.clear();
    await block(env);
    expect(types(env)).toEqual(["created", "closed"]);
  });

  it(`stops after MAX_HOPS (${String(MAX_HOPS)}) transactions and keeps the newest`, async () => {
    const env = setup();
    await block(env, () => {
      let p = env.chain.create(P, offerDatum(), tx(1));
      for (let i = 0; i < MAX_HOPS + 2; i++) {
        p = env.chain.step(
          p,
          offerDatum({ rewardsTo: i % 2 ? PAYEE : null }),
          tx(2 + i),
          [lenderBack()],
          [lenderToken(env.chain)],
        );
      }
    });
    const events = env.store.events(P);
    expect(events).toHaveLength(MAX_HOPS);
    expect(events.every((e) => e.type === "payouts")).toBe(true);
    expect(env.store.getPosition(P)?.position.utxo.txHash).toBe(tx(MAX_HOPS + 3));
  });

  it("IDX-3 guesses no event for a transaction whose spent state does not decode", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => {
      p = env.chain.create(P, offerDatum(), tx(1));
      env.chain.undecodable.add(`${tx(1)}#0`);
      env.chain.move(
        p,
        offerDatum({ rewardsTo: PAYEE }),
        tx(2),
        [lenderBack()],
        [lenderToken(env.chain)],
      );
    });
    expect(types(env)).toEqual([]);
    expect(env.store.getPosition(P)?.position.datum.terms.rewardsTo).toBe(PAYEE);
  });
});

describe("Indexer: only authentic positions (SM-G02, IDX-4)", () => {
  function forged(env: Env, amount: { unit: string; quantity: string }[], decoded: Position) {
    const [u] = [
      env.chain.submit(
        tx(9),
        [],
        [
          {
            output: {
              address: deployment.loan.address,
              amount: [{ unit: "lovelace", quantity: "2000000" }, ...amount],
            },
          },
        ],
      ),
    ];
    env.chain.decoded.set(`${tx(9)}#0`, { ...decoded, utxo: { txHash: tx(9), outputIndex: 0 } });
    return u;
  }

  it("skips a UTxO whose datum decodes but holds no state token", async () => {
    const env = setup();
    const r = await block(env, () =>
      forged(env, [], position(P, offerDatum(), { txHash: tx(9), outputIndex: 0 })),
    );
    expect(r.skipped).toBe(1);
    expect(env.store.getPosition(P)).toBeNull();
  });

  it("NP-01 skips a UTxO holding two state tokens", async () => {
    const env = setup();
    const r = await block(env, () =>
      forged(
        env,
        [
          { unit: stateUnitOf(P), quantity: "1" },
          { unit: stateUnitOf(id("b2")), quantity: "1" },
        ],
        position(P, offerDatum(), { txHash: tx(9), outputIndex: 0 }),
      ),
    );
    expect(r.skipped).toBe(1);
    expect(env.store.getPosition(P)).toBeNull();
  });

  it("skips a decoded position whose state unit is not the deployment's", async () => {
    const env = setup();
    const p = position(P, offerDatum(), { txHash: tx(9), outputIndex: 0 });
    const r = await block(env, () =>
      forged(env, [{ unit: stateUnitOf(P), quantity: "1" }], {
        ...p,
        units: { ...p.units, state: h("99", 29) },
      }),
    );
    expect(r.skipped).toBe(1);
  });

  it("skips a UTxO the SDK refuses or throws on", async () => {
    const env = setup();
    env.indexer = new Indexer({
      chain: env.chain,
      store: env.store,
      deployment: () => deployment,
      decodePosition: () => {
        throw new Error("DataError");
      },
      decodeSettings: null,
      logger,
      status: env.status,
    });
    const r = await block(env, () => env.chain.create(P, offerDatum(), tx(1)));
    expect(r.skipped).toBe(1);
  });

  it("IDX-4 keeps a known position whose UTxO stops decoding, and counts it", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    await block(env, () => {
      const q = env.chain.move(
        p,
        offerDatum({ rewardsTo: PAYEE }),
        tx(2),
        [lenderBack()],
        [lenderToken(env.chain)],
      );
      env.chain.undecodable.add(`${q?.utxo.txHash ?? ""}#0`);
    });
    expect(env.store.getPosition(P)?.state).toBe("offer");
    expect(env.status.report().undecodable).toBe(1);
    expect(types(env)).toEqual(["created"]);
  });
});

describe("Indexer: Settings and the price record", () => {
  function deploy(env: Env, priceCbor: string, n = 0xf0) {
    env.chain.submit(
      tx(n),
      [],
      [
        plainOutput(deployment.settings.address, [
          { unit: settingsUnit(deployment), quantity: "1" },
        ]),
        plainOutput(deployment.price.address, [{ unit: priceUnit(deployment), quantity: "1" }], {
          plutusData: priceCbor,
        }),
      ],
    );
  }

  it("snapshots the live Settings and price record each sync", async () => {
    const env = setup();
    await block(env, () => {
      deploy(env, priceDatum(priceRecord(450_000, 1, 5), null, null));
    });
    expect(env.store.settings()).toEqual(settings);
    expect(env.store.price()).toEqual({
      current: { num: 450_000n, den: 1n, asOf: 5 },
      next: null,
      nextApply: null,
    });
  });

  it("forgets them when they can no longer be read", async () => {
    const env = setup();
    await block(env, () => {
      deploy(env, priceDatum(priceRecord(450_000, 1, 5), null, null));
    });
    await block(env, () => {
      deploy(env, priceDatum(priceRecord(460_000, 1, 6), null, null), 0xf1);
    });
    // Two Settings and two price records: ambiguous, so neither is trusted.
    expect(env.store.settings()).toBeNull();
    expect(env.store.price()).toBeNull();
  });

  it("leaves Settings unknown without the SDK's decoder", async () => {
    const env = setup({ decodeSettings: false });
    await block(env, () => {
      deploy(env, priceDatum(priceRecord(450_000, 1, 5), null, null));
    });
    expect(env.store.settings()).toBeNull();
    expect(env.store.price()).not.toBeNull();
  });

  it("ignores a Settings UTxO whose decoder throws", async () => {
    const env = setup();
    env.indexer = new Indexer({
      chain: env.chain,
      store: env.store,
      deployment: () => deployment,
      decodePosition: env.chain.decoder,
      decodeSettings: () => {
        throw new Error("bad");
      },
      logger,
      status: env.status,
    });
    await block(env, () => {
      deploy(env, priceDatum(priceRecord(450_000, 1, 5), null, null));
    });
    expect(env.store.settings()).toBeNull();
  });
});

describe("Indexer: chain reorganisations and resets (IDX-5, IDX-6)", () => {
  it("unwinds a rolled-back Take and re-reads the chain", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    const forkHeight = env.chain.blocks.length;
    await block(env, () => take(env.chain, p, 2));
    expect(env.store.getPosition(P)?.state).toBe("active");
    // The Take's block is replaced; the Offer is live again.
    env.chain.fork(forkHeight, [h("f1", 32), h("f2", 32)], 9_000_000);
    env.chain.live.delete(`${tx(2)}#0`);
    const offerUtxo = env.chain.all.get(`${tx(1)}#0`);
    if (offerUtxo === undefined) throw new Error("no offer");
    env.chain.live.set(`${tx(1)}#0`, offerUtxo);
    const r = await env.indexer.tick();
    expect(r.rolledBack).toBe(true);
    expect(types(env)).toEqual(["created"]);
    expect(env.store.getPosition(P)?.state).toBe("offer");
  });

  it("reopens a position whose Close was rolled back", async () => {
    const env = setup();
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    const forkHeight = env.chain.blocks.length;
    await block(env, () => env.chain.move(p, null, tx(2), [], [lenderToken(env.chain)]));
    expect(env.store.getPosition(P)?.state).toBe("closed");
    env.store.rollbackAfter(env.chain.blocks[forkHeight - 1]?.slot ?? 0);
    expect(env.store.getPosition(P)?.state).toBe("offer");
    expect(types(env)).toEqual(["created"]);
  });

  it("forgets positions first seen after the fork point", () => {
    const store = new Store();
    store.upsertLive(position(P, offerDatum(), { txHash: tx(1), outputIndex: 0 }), {
      txHash: tx(1),
      slot: 50,
      time: 1,
    });
    store.rollbackAfter(40);
    expect(store.getPosition(P)).toBeNull();
  });

  it("clears the index when no kept block is on the chain any more (a reset devnet)", async () => {
    const env = setup();
    await block(env, () => env.chain.create(P, offerDatum(), tx(1)));
    env.chain.fork(0, [h("c1", 32)], 5);
    env.chain.live.clear();
    await env.indexer.tick();
    expect(env.store.getPosition(P)).toBeNull();
    expect(env.status.report().resets).toBe(1);
  });

  it("starts over on a new deployment (IDX-7)", async () => {
    const env = setup();
    await block(env, () => env.chain.create(P, offerDatum(), tx(1)));
    let current = deployment;
    const indexer = new Indexer({
      chain: env.chain,
      store: env.store,
      deployment: () => current,
      decodePosition: env.chain.decoder,
      decodeSettings: null,
      logger,
      status: env.status,
    });
    current = { ...deployment, deployedAt: "2026-12-14T00:00:00Z" };
    env.chain.next();
    await indexer.tick();
    // Same chain, so the Offer is read again, under the new deployment's index.
    expect(env.status.report().resets).toBe(1);
    expect(types(env)).toEqual(["created"]);
  });

  it("is idle without a deployment", async () => {
    const env = setup();
    const indexer = new Indexer({
      chain: env.chain,
      store: env.store,
      deployment: () => null,
      decodePosition: env.chain.decoder,
      decodeSettings: null,
      logger,
      status: env.status,
    });
    expect(await indexer.tick()).toMatchObject({ scanned: false });
    expect(env.status.report()).toMatchObject({ state: "idle", reason: "not_deployed" });
  });

  it("IDX-8 re-reads while the tip moves, and fails after three moves", async () => {
    const env = setup();
    env.chain.next();
    const moving = env.chain.blocks.at(-1);
    if (moving === undefined) throw new Error("no block");
    env.chain.tipQueue.push(moving, { ...moving, hash: h("77", 32) });
    expect((await env.indexer.syncOnce()).scanned).toBe(true);
    env.chain.next();
    const b = env.chain.blocks.at(-1);
    if (b === undefined) throw new Error("no block");
    for (let i = 0; i < 4; i++)
      env.chain.tipQueue.push({ ...b, hash: h((0x80 + i).toString(16), 32) });
    expect(await env.indexer.tick()).toMatchObject({ scanned: false });
    expect(env.status.report()).toMatchObject({ state: "error" });
  });

  it("reports an after-sync failure without failing the sync", async () => {
    const env = setup();
    const indexer = new Indexer({
      chain: env.chain,
      store: env.store,
      deployment: () => deployment,
      decodePosition: env.chain.decoder,
      decodeSettings: null,
      logger,
      status: env.status,
      afterSync: () => Promise.reject(new Error("holders down")),
    });
    env.chain.next();
    env.chain.create(P, offerDatum(), tx(1));
    expect((await indexer.tick()).changed).toEqual([P]);
    expect(env.status.report().state).toBe("synced");
  });
});

describe("Indexer on an indexer asked by address (Yaci Store, IDX-1)", () => {
  it("finds an Active position it never saw as an Offer, through the enterprise address history", async () => {
    const env = setup();
    env.chain.byAddress = true;
    await block(env, () => {
      const p = env.chain.create(P, offerDatum(), tx(1));
      take(env.chain, p, 2);
    });
    expect(env.store.getPosition(P)?.state).toBe("active");
    expect(types(env)).toEqual(["created", "taken"]);
    // Later moves at the base address are found through the position's own stake credential.
    await block(env, () => {
      const p = env.chain.decoded.get(`${tx(2)}#0`);
      if (p === undefined) throw new Error("no loan");
      env.chain.move(p, endedDatum("proceeds"), tx(3), [], [borrowerToken(env.chain)]);
    });
    expect(types(env)).toEqual(["created", "taken", "repaid"]);
  });

  it("follows a stored Offer to an Active it cannot list yet, and asks for it next time", async () => {
    const env = setup();
    env.chain.byAddress = true;
    let p!: Position;
    await block(env, () => (p = env.chain.create(P, offerDatum(), tx(1))));
    // The stake scan misses the Take: only the forward walk finds the loan.
    await block(env, () => {
      take(env.chain, p, 2);
      env.chain.history.pop();
    });
    expect(types(env)).toEqual(["created", "taken"]);
    expect(env.store.getPosition(P)?.state).toBe("active");
    expect(env.store.loanStakes().map((s) => s.hash)).toContain(p.stake.scriptHash);
  });
});
