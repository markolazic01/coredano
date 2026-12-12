import { beforeEach, describe, expect, it } from "vitest";
import type { ChainReader } from "../src/chain/types.js";
import type { Deployment } from "../src/deployment.js";
import { Indexer, closingKind } from "../src/indexer.js";
import { IndexerStatus } from "../src/indexer-status.js";
import { createLogger } from "../src/logger.js";
import type { DecodePosition } from "../src/sdk.js";
import { Store } from "../src/store.js";
import { FakeChain, active, deployment, h, offer } from "./fakes.js";

const N1 = h("a1", 32);
const N2 = h("a2", 32);
const T0 = Date.UTC(2026, 11, 11);
const ref = (byte: string, outputIndex = 0) => ({ txHash: h(byte, 32), outputIndex });

let chain: FakeChain;
let store: Store;
let indexer: Indexer;
let status: IndexerStatus;
let current: Deployment | null;

function makeIndexer(
  over: { chain?: ChainReader; decodePosition?: DecodePosition; store?: Store } = {},
): Indexer {
  return new Indexer({
    chain: over.chain ?? chain,
    store: over.store ?? store,
    deployment: () => current,
    decodePosition: over.decodePosition ?? chain.decoder,
    logger: createLogger("silent"),
    status,
  });
}

beforeEach(() => {
  chain = new FakeChain();
  store = new Store();
  current = deployment;
  status = new IndexerStatus(() => T0, 30_000);
  indexer = makeIndexer();
  chain.addBlock("b0", T0);
});

const eventTypes = (name: string) => store.events(name).map((e) => e.type);

describe("indexer lifecycle", () => {
  it("indexes a new offer with a created event", async () => {
    chain.addBlock("b1", T0 + 1000);
    chain.put(offer(N1, ref("c1")));
    const result = await indexer.syncOnce();
    expect(result).toEqual({ scanned: true, rolledBack: false, skipped: 0 });
    expect(store.getPosition(N1)).toMatchObject({
      kind: "offer",
      closedAs: null,
      principalAmount: "400000000",
    });
    expect(store.events(N1)).toEqual([
      { type: "created", txHash: h("c1", 32), slot: 10, time: T0 + 1000 },
    ]);
  });

  it("reads the script once per new block and not at all when the tip is unchanged", async () => {
    await indexer.syncOnce();
    expect(await indexer.syncOnce()).toMatchObject({ scanned: false });
    expect(chain.calls.filter((c) => c === "scriptUtxos")).toHaveLength(1);
  });

  it("records accept, then repay before default_from", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    chain.spend(ref("c1"), h("d1", 32));
    chain.put(active(N1, ref("d1"), { repayFrom: T0 + 5000, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    expect(store.getPosition(N1)).toMatchObject({ kind: "active", repayFrom: T0 + 5000 });
    expect(store.getPosition(N1)?.expiresAt).toBe(2_000_000_000_000);

    chain.addBlock("b2", T0 + 6000);
    chain.spend(ref("d1"), h("e1", 32));
    await indexer.syncOnce();
    expect(store.getPosition(N1)).toMatchObject({ closedAs: "repaid", closedAt: T0 + 6000 });
    expect(eventTypes(N1)).toEqual(["created", "accepted", "repaid"]);
  });

  it("records a claim when the loan is spent at or after default_from", async () => {
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 9000);
    chain.spend(ref("d1"), h("e1", 32));
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBe("claimed");
    expect(eventTypes(N1)).toEqual(["accepted", "claimed"]);
  });

  it("records a cancel at the spending transaction, the NFT burned", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 2000);
    chain.spend(ref("c1"), h("f1", 32));
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBe("cancelled");
    expect(store.events(N1).at(-1)).toEqual({
      type: "cancelled",
      txHash: h("f1", 32),
      slot: 10,
      time: T0 + 2000,
    });
  });

  it("stores openedAt from the accept transaction (LC-08)", async () => {
    chain.addBlock("b1", T0 + 4000);
    chain.put(active(N1, ref("d1"), { repayFrom: T0 + 5000, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.openedAt).toBe(T0 + 4000);
  });
});

describe("positions missed between two scans (LC-03)", () => {
  it("follows an offer accepted and repaid between scans: created, accepted, repaid", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    chain.spend(ref("c1"), h("d1", 32));
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    chain.addBlock("b2", T0 + 2000);
    chain.spend(ref("d1"), h("e1", 32));
    await indexer.syncOnce();
    expect(eventTypes(N1)).toEqual(["created", "accepted", "repaid"]);
    expect(store.getPosition(N1)).toMatchObject({
      kind: "active",
      closedAs: "repaid",
      openedAt: T0 + 1000,
    });
    expect(store.stats().repaidLoans).toBe(1);
  });

  it("follows an offer accepted then claimed between scans", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    chain.spend(ref("c1"), h("d1", 32));
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 2000 }));
    chain.addBlock("b2", T0 + 3000);
    chain.spend(ref("d1"), h("e1", 32));
    await indexer.syncOnce();
    expect(eventTypes(N1)).toEqual(["created", "accepted", "claimed"]);
  });

  it("records the accept and keeps the loan live when its spender is not known yet", async () => {
    chain.byAddress = true;
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    chain.spend(ref("c1"), h("d1", 32));
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    chain.history.length = 0; // the stake scan has nothing: only the spender says where it went
    await indexer.syncOnce();
    expect(store.getPosition(N1)).toMatchObject({ kind: "active", closedAs: null });
    expect(eventTypes(N1)).toEqual(["created", "accepted"]);
  });

  it("keeps an offer whose NFT moved to an output that does not decode", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    chain.spend(ref("c1"), h("d1", 32));
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    chain.utxos.clear();
    chain.positions.delete(`${h("c1", 32)}#0`);
    const decoder = chain.decoder;
    const broken = makeIndexer({
      decodePosition: (u) => (u.input.txHash === h("d1", 32) ? null : decoder(u)),
    });
    chain.spend({ txHash: h("d1", 32), outputIndex: 0 }, h("e1", 32));
    await broken.syncOnce();
    expect(store.getPosition(N1)).toMatchObject({ kind: "offer", closedAs: null });
  });
});

describe("loans the store has never seen, on an indexer asked by address (IDX-1, LC-04)", () => {
  beforeEach(() => {
    chain.byAddress = true;
  });

  it("finds a loan whose offer was created and accepted before the first scan", async () => {
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    expect(store.getPosition(N1)).toMatchObject({ kind: "active", closedAs: null });
  });

  it("finds it again after a chain reset wiped the store", async () => {
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    store.putRewards(h("12", 28), [{ epoch: 3, lovelace: 5n }]);
    chain.fork(0, ["r0", "r1"], T0 + 10);
    chain.put(active(N2, ref("d2"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    chain.utxos.delete(`${h("d1", 32)}#0`);
    expect((await indexer.syncOnce()).rolledBack).toBe(true);
    expect(store.getPosition(N1)).toBeNull();
    expect(store.getPosition(N2)?.kind).toBe("active");
    // The old chain's rewards are gone with it (IDX-6).
    expect(store.rewardsFor(h("12", 28))).toEqual([]);
    expect(status.report().resets).toBe(1);
  });
});

describe("indexer with an unknown spender (IDX-3, LC-05)", () => {
  beforeEach(async () => {
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 5000);
    chain.utxos.clear();
  });

  it("never guesses: the loan stays live and no event is written", async () => {
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBeNull();
    expect(eventTypes(N1)).toEqual(["accepted"]);
  });

  it("closes it at the spender's time once known, even after default_from", async () => {
    chain.addBlock("b2", T0 + 9000);
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBeNull();

    // Repaid at T0 + 5000, seen only now: the spender's time decides.
    chain.spent.set(`${h("d1", 32)}#0`, { txHash: h("e1", 32), slot: 10, time: T0 + 5000 });
    chain.addBlock("b3", T0 + 10_000);
    await indexer.syncOnce();
    expect(store.getPosition(N1)).toMatchObject({ closedAs: "repaid", closedAt: T0 + 5000 });
  });
});

describe("indexer defensive decoding", () => {
  it("skips and counts UTxOs that do not decode", async () => {
    chain.put(offer(N1, ref("c1")));
    chain.positions.clear();
    expect((await indexer.syncOnce()).skipped).toBe(1);
    expect(store.livePositions()).toEqual([]);
  });

  it("skips a valid-looking datum without the position NFT", async () => {
    chain.put(offer(N1, ref("c1")));
    const utxo = [...chain.utxos.values()][0];
    if (utxo) utxo.output.amount = [{ unit: "lovelace", quantity: "2000000" }];
    expect((await indexer.syncOnce()).skipped).toBe(1);
    expect(store.getPosition(N1)).toBeNull();
  });

  it("skips a UTxO whose decoder throws", async () => {
    chain.put(offer(N1, ref("c1")));
    const throwing = makeIndexer({
      decodePosition: () => {
        throw new Error("bad cbor");
      },
    });
    expect((await throwing.syncOnce()).skipped).toBe(1);
  });

  it("keeps a known position whose UTxO stops decoding, and counts it (IDX-4)", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    const broken = makeIndexer({ decodePosition: () => null });
    expect((await broken.syncOnce()).skipped).toBe(1);
    expect(store.getPosition(N1)?.closedAs).toBeNull();
    expect(status.report()).toMatchObject({ skipped: 1, undecodable: 1 });
  });
});

describe("fork search and tip races (IDX-5, IDX-8)", () => {
  it("treats a block the provider can't find as an error, not as a fork", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    chain.missingHeights.add(0);
    await indexer.tick();
    expect(store.getPosition(N1)?.kind).toBe("offer");
    expect(status.report()).toMatchObject({ state: "error", resets: 0 });
    expect(status.report().lastError).toMatch(/block 0 is unknown/);
  });

  it("re-reads the script when the tip moved during the scan", async () => {
    chain.addBlock("b1", T0 + 1000);
    const b0 = chain.blocks[0];
    if (!b0) throw new Error("no block");
    chain.tipQueue.push(b0, b0);
    // First read says b0; the check after the scan says b0 too, so b0 is recorded...
    await indexer.syncOnce();
    expect(store.tip()?.hash).toBe("b0");
    // ...next, the tip moves between the two reads: the scan is redone at b1.
    chain.addBlock("b2", T0 + 2000);
    const b1 = chain.blocks[1];
    if (!b1) throw new Error("no block");
    chain.tipQueue.push(b1);
    await indexer.syncOnce();
    expect(store.tip()?.hash).toBe("b2");
    expect(chain.calls.filter((c) => c === "scriptUtxos")).toHaveLength(3);
  });

  it("fails the sync when the tip never settles", async () => {
    const moving = [1, 2, 3, 4].map((i) => ({
      height: i,
      hash: `m${String(i)}`,
      slot: i,
      time: T0,
    }));
    chain.tipQueue.push(...moving);
    await expect(indexer.syncOnce()).rejects.toThrow(/kept moving/);
    expect(store.tip()).toBeNull();
  });
});

describe("deployment changes (IDX-6, IDX-7)", () => {
  it("idles without a deployment and starts when it appears", async () => {
    current = null;
    await indexer.tick();
    expect(status.report()).toMatchObject({ state: "idle", reason: "not_deployed" });
    expect(chain.calls).toEqual([]);
    current = deployment;
    chain.put(offer(N1, ref("c1")));
    await indexer.tick();
    expect(status.report().state).toBe("synced");
    expect(store.getPosition(N1)?.kind).toBe("offer");
  });

  it("starts over when the deployment changes", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.tick();
    store.putEpochYields([{ epoch: 1, rewards: 1n, activeStake: 2n }]);
    current = { ...deployment, deployedAt: "2026-12-12T00:00:00Z" };
    chain.utxos.clear();
    await indexer.tick();
    expect(store.getPosition(N1)).toBeNull();
    expect(store.epochYields(10)).toEqual([]);
    expect(status.report()).toMatchObject({ state: "synced", resets: 1 });
  });
});

describe("indexer rollbacks", () => {
  it("drops a position whose creation was rolled back", async () => {
    chain.addBlock("b1", T0 + 1000);
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.utxos.clear();
    chain.fork(1, ["b1x", "b2x"], T0 + 2000);
    const result = await indexer.syncOnce();
    expect(result.rolledBack).toBe(true);
    expect(store.getPosition(N1)).toBeNull();
    expect(store.tip()?.hash).toBe("b2x");
  });

  it("reopens a position whose cancel was rolled back", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 1000);
    const utxo = chain.utxos.get(`${h("c1", 32)}#0`);
    chain.spend(ref("c1"), h("f1", 32));
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBe("cancelled");

    chain.fork(1, ["b1x"], T0 + 1500);
    if (utxo) chain.utxos.set(`${h("c1", 32)}#0`, utxo);
    expect((await indexer.syncOnce()).rolledBack).toBe(true);
    expect(store.getPosition(N1)?.closedAs).toBeNull();
    expect(eventTypes(N1)).toEqual(["created"]);
  });

  it("detects a same-height fork and resets when no stored block is canonical", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.fork(0, ["b0x"], T0);
    chain.put(offer(N2, ref("c2")));
    chain.utxos.delete(`${h("c1", 32)}#0`);
    expect((await indexer.syncOnce()).rolledBack).toBe(true);
    expect(store.getPosition(N1)).toBeNull();
    expect(store.getPosition(N2)?.kind).toBe("offer");
  });
});

describe("closingKind", () => {
  it("classifies by the spec's time rules", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    const base = store.getPosition(N1);
    if (!base) throw new Error("missing");
    expect(closingKind({ ...base, kind: "offer" }, 500)).toBe("cancelled");
    expect(closingKind({ ...base, kind: "active", defaultFrom: 100 }, 99)).toBe("repaid");
    expect(closingKind({ ...base, kind: "active", defaultFrom: 100 }, 100)).toBe("claimed");
  });
});

describe("indexer loop", () => {
  it("keeps polling after a failed sync", async () => {
    const failing = new FakeChain();
    const loop = makeIndexer({ chain: failing, decodePosition: failing.decoder });
    loop.start(5);
    await new Promise((r) => setTimeout(r, 30));
    loop.stop();
    expect(failing.calls.filter((c) => c === "tip").length).toBeGreaterThan(1);
    expect(status.report()).toMatchObject({ state: "error", lastError: "no blocks" });
  });
});
