// Model-based test of the position lifecycle as indexed: random chains of create, accept,
// cancel, repay and claim, with scans at random moments (many changes can land between two),
// on an indexer that is asked by address like Yaci Store.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Indexer } from "../src/indexer.js";
import { IndexerStatus } from "../src/indexer-status.js";
import { createLogger } from "../src/logger.js";
import { Store } from "../src/store.js";
import { FakeChain, active, deployment, offer } from "./fakes.js";

type OnChain = "offer" | "active" | "cancelled" | "repaid" | "claimed";

interface Model {
  state: Map<number, OnChain>;
  defaultFrom: Map<number, number>;
}

interface Real {
  chain: FakeChain;
  store: Store;
  indexer: Indexer;
}

const T0 = Date.UTC(2026, 11, 11);
const hx = (prefix: string, i: number) => (prefix + i.toString(16).padStart(3, "0")).repeat(16);
const nameOf = (i: number) => hx("a", i);
const offerRef = (i: number) => ({ txHash: hx("c", i), outputIndex: 0 });
const loanRef = (i: number) => ({ txHash: hx("d", i), outputIndex: 0 });

function nextBlock(chain: FakeChain): number {
  const time = T0 + chain.blocks.length * 1000;
  chain.addBlock(`b${String(chain.blocks.length)}`, time);
  return time;
}

class Create implements fc.AsyncCommand<Model, Real> {
  constructor(readonly i: number) {}
  check = (m: Readonly<Model>) => !m.state.has(this.i);
  run(m: Model, r: Real): Promise<void> {
    nextBlock(r.chain);
    r.chain.put(offer(nameOf(this.i), offerRef(this.i)));
    m.state.set(this.i, "offer");
    return Promise.resolve();
  }
  toString = () => `create(${String(this.i)})`;
}

class Accept implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly i: number,
    readonly termMs: number,
  ) {}
  check = (m: Readonly<Model>) => m.state.get(this.i) === "offer";
  run(m: Model, r: Real): Promise<void> {
    const time = nextBlock(r.chain);
    r.chain.spend(offerRef(this.i), loanRef(this.i).txHash);
    const defaultFrom = time + this.termMs;
    r.chain.put(active(nameOf(this.i), loanRef(this.i), { repayFrom: time, defaultFrom }));
    m.state.set(this.i, "active");
    m.defaultFrom.set(this.i, defaultFrom);
    return Promise.resolve();
  }
  toString = () => `accept(${String(this.i)}, ${String(this.termMs)})`;
}

class Cancel implements fc.AsyncCommand<Model, Real> {
  constructor(readonly i: number) {}
  check = (m: Readonly<Model>) => m.state.get(this.i) === "offer";
  run(m: Model, r: Real): Promise<void> {
    nextBlock(r.chain);
    r.chain.spend(offerRef(this.i), hx("f", this.i));
    m.state.set(this.i, "cancelled");
    return Promise.resolve();
  }
  toString = () => `cancel(${String(this.i)})`;
}

/** Repay before default_from, claim at or after it: the ledger allows exactly one of them. */
class Close implements fc.AsyncCommand<Model, Real> {
  constructor(readonly i: number) {}
  check = (m: Readonly<Model>) => m.state.get(this.i) === "active";
  run(m: Model, r: Real): Promise<void> {
    const time = nextBlock(r.chain);
    r.chain.spend(loanRef(this.i), hx("e", this.i));
    m.state.set(this.i, time >= (m.defaultFrom.get(this.i) ?? 0) ? "claimed" : "repaid");
    return Promise.resolve();
  }
  toString = () => `close(${String(this.i)})`;
}

class Idle implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  run(_m: Model, r: Real): Promise<void> {
    nextBlock(r.chain);
    return Promise.resolve();
  }
  toString = () => "block";
}

class Sync implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    await r.indexer.syncOnce();
    for (const [i, state] of m.state) {
      const row = r.store.getPosition(nameOf(i));
      if (state === "offer" || state === "active") {
        // Live on chain: always indexed, with the right kind.
        expect(row).toMatchObject({ kind: state, closedAs: null });
      } else if (row !== null) {
        // Closed on chain: if it was ever seen, it is closed the way the chain closed it.
        expect(row.closedAs).toBe(state);
        for (const e of r.store.events(nameOf(i))) expect(e.txHash).toMatch(/^[0-9a-f]{64}$/);
      }
      // Every live state has a way out on chain: an offer can always be cancelled, a loan
      // repaid before default_from or claimed from it. Closed states are final.
      if (state === "offer") expect(new Cancel(i).check(m)).toBe(true);
      if (state === "active") expect(new Close(i).check(m)).toBe(true);
    }
  }
  toString = () => "sync";
}

describe("indexed position lifecycle (model-based)", () => {
  it("matches the chain after any interleaving of transactions and scans", async () => {
    const ids = fc.nat({ max: 2 });
    const commands = fc.commands(
      [
        ids.map((i) => new Create(i)),
        fc.tuple(ids, fc.nat({ max: 5000 })).map(([i, term]) => new Accept(i, term)),
        ids.map((i) => new Cancel(i)),
        ids.map((i) => new Close(i)),
        fc.constant(new Idle()),
        fc.constant(new Sync()),
      ],
      { size: "large", maxCommands: 80 },
    );
    await fc.assert(
      fc.asyncProperty(commands, async (cmds) => {
        const chain = new FakeChain();
        chain.byAddress = true;
        chain.addBlock("b0", T0);
        const store = new Store();
        const indexer = new Indexer({
          chain,
          store,
          deployment: () => deployment,
          decodePosition: chain.decoder,
          logger: createLogger("silent"),
          status: new IndexerStatus(() => T0, 30_000),
        });
        const model: Model = { state: new Map(), defaultFrom: new Map() };
        await fc.asyncModelRun(
          () => ({ model, real: { chain, store, indexer } }),
          [...cmds, new Sync()],
        );
      }),
      { seed: 42, numRuns: 300 },
    );
  });
});
