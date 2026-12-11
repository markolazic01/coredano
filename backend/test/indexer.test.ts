import { beforeEach, describe, expect, it } from "vitest";
import { Indexer, closingKind } from "../src/indexer.js";
import { createLogger } from "../src/logger.js";
import { Store } from "../src/store.js";
import { FakeChain, active, deployment, h, offer } from "./fakes.js";

const N1 = h("a1", 32);
const N2 = h("a2", 32);
const T0 = Date.UTC(2026, 11, 11);
const ref = (byte: string, outputIndex = 0) => ({ txHash: h(byte, 32), outputIndex });

let chain: FakeChain;
let store: Store;
let indexer: Indexer;

beforeEach(() => {
  chain = new FakeChain();
  store = new Store();
  indexer = new Indexer({
    chain,
    store,
    deployment,
    decodePosition: chain.decoder,
    logger: createLogger("silent"),
  });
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

  it("records a cancel and falls back to the tip when the spender is unknown", async () => {
    chain.put(offer(N1, ref("c1")));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 2000);
    chain.utxos.clear();
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBe("cancelled");
    expect(store.events(N1).at(-1)).toEqual({
      type: "cancelled",
      txHash: "",
      slot: 10,
      time: T0 + 2000,
    });
  });
});

describe("indexer with an unknown spender", () => {
  beforeEach(async () => {
    chain.put(active(N1, ref("d1"), { repayFrom: T0, defaultFrom: T0 + 9000 }));
    await indexer.syncOnce();
    chain.addBlock("b1", T0 + 5000);
    chain.utxos.clear();
  });

  it("closes a loan as repaid when the tip is still before default_from", async () => {
    await indexer.syncOnce();
    expect(store.getPosition(N1)?.closedAs).toBe("repaid");
  });

  it("waits for the spender once default_from has passed, rather than guess a claim", async () => {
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
    const throwing = new Indexer({
      chain,
      store,
      deployment,
      decodePosition: () => {
        throw new Error("bad cbor");
      },
      logger: createLogger("silent"),
    });
    expect((await throwing.syncOnce()).skipped).toBe(1);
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
    const loop = new Indexer({
      chain: failing,
      store,
      deployment,
      decodePosition: failing.decoder,
      logger: createLogger("silent"),
    });
    loop.start(5);
    await new Promise((r) => setTimeout(r, 30));
    loop.stop();
    expect(failing.calls.filter((c) => c === "tip").length).toBeGreaterThan(1);
  });
});
