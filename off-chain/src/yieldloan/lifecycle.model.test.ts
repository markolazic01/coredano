// Model-based test of the builders' state machine (docs/stage1 state map,
// "SDK builder preconditions"): one position on an in-memory chain, driven by
// random waits, Settings changes and every builder. The model predicts each
// outcome (built, or refused with a reason); after every step the position is
// in a defined phase that still has an exit.
import { slotAt, timeAt, type UTxO } from "@meshsdk/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { bech32Address, parseDatum, YieldLoanError, type YieldLoanErrorReason } from "./data.js";
import {
  decodePositionDatum,
  encodeActiveDatum,
  encodeOfferDatum,
  type ProtocolSettings,
} from "./datum.js";
import { decodePosition } from "./position.js";
import {
  fakeFetcher,
  network,
  settings as initialSettings,
  settingsUtxo,
  SYSTEM_START,
  testDeployment,
} from "./test/chain.js";
import {
  borrowerAddress,
  hash32,
  lenderAddress,
  principalUnit,
  terms as fixtureTerms,
  utxo,
} from "./test/fixtures.js";
import {
  buildAcceptOfferTx,
  buildCancelOfferTx,
  buildClaimDefaultTx,
  buildRepayTx,
  type PositionInput,
} from "./tx.js";
import type { Position, YieldLoanContext } from "./types.js";
import { submitMarginMs } from "./validity.js";

const { scriptHash } = testDeployment.yieldloan;
const NOW = SYSTEM_START + 3_600_000;
const HORIZON_MS = 129_600_000;
const MARGIN = submitMarginMs(HORIZON_MS);
const terms = { ...fixtureTerms, durationMs: 300_000 };
const name = hash32("4e");
const reserve = 2_000_000n;

type Phase = "offer" | "active" | "closed";

interface Model {
  now: number;
  phase: Phase;
  expiresAt: number;
  settings: ProtocolSettings;
  repayFrom: number;
  defaultFrom: number;
}

/** The chain: the live and spent UTxOs, and the latest view of the position. */
class Chain {
  live: UTxO[];
  spent: UTxO[] = [];
  /** The offer as its lender and borrowers first saw it; it goes stale. */
  readonly offer: Position;
  /** The latest view: the offer, then the loan. */
  position: Position;
  private refs = 0;

  constructor(offer: UTxO) {
    this.live = [offer, settingsUtxo()];
    this.offer = decoded(offer);
    this.position = this.offer;
  }

  context(): YieldLoanContext {
    return {
      deployment: testDeployment,
      fetcher: fakeFetcher(this.live, this.spent),
      network: "devnet",
      networkConfig: network,
      horizonMs: HORIZON_MS,
    };
  }

  /** A transaction landed: `gone` is spent, `created` appears. */
  apply(gone: (u: UTxO) => boolean, created: UTxO[]): void {
    this.spent.push(...this.live.filter(gone));
    this.live = [...this.live.filter((u) => !gone(u)), ...created];
  }

  nextRef() {
    this.refs += 1;
    return { txHash: hash32((0x10 + this.refs).toString(16).slice(-2)), outputIndex: 0 };
  }
}

function decoded(u: UTxO): Position {
  const position = decodePosition(u, testDeployment);
  if (position === null) throw new Error("not a position");
  return position;
}

const holdsPosition = (u: UTxO) => u.output.amount.some((a) => a.unit === scriptHash + name);
const holdsSettings = (u: UTxO) =>
  u.output.amount.some((a) => a.unit === testDeployment.settings.policyId);

const wallet = (address: string) => {
  const funds = utxo({ txHash: hash32("01"), outputIndex: 0 }, address, {
    lovelace: 1_000_000_000n,
    [principalUnit]: 500_000_000n,
  });
  const collateralUtxo = utxo({ txHash: hash32("02"), outputIndex: 0 }, address, {
    lovelace: 10_000_000n,
  });
  return { walletAddress: address, walletUtxos: [funds, collateralUtxo], collateralUtxo };
};

/** The first moment of the first slot at or after `t`: when a range may start. */
const slotStart = (t: number) => timeAt(network, slotAt(network, t, "up"));

type Outcome = "built" | YieldLoanErrorReason;

/** Which (command, outcome) pairs the runs reached, so the test proves it visits every phase. */
const reached = new Set<string>();

async function outcomeOf<T>(run: () => Promise<T>): Promise<{ outcome: Outcome; value?: T }> {
  try {
    return { outcome: "built", value: await run() };
  } catch (error) {
    if (error instanceof YieldLoanError) return { outcome: error.reason };
    throw error;
  }
}

const isOrdered = (m: Model, openedAt: number) =>
  openedAt < m.repayFrom && m.repayFrom < m.defaultFrom;

// The model's predictions, one per builder.

function expectAccept(m: Model): Outcome {
  if (m.phase !== "offer") return "gone";
  if (m.settings.paused) return "rejected";
  if (m.expiresAt - m.now < MARGIN) return "too-late";
  const { repayWindowMs, graceMs } = m.settings;
  if (repayWindowMs >= terms.durationMs || repayWindowMs + graceMs <= 0) return "rejected";
  return "built";
}

function expectRepay(m: Model): Outcome {
  if (m.phase === "offer") return "rejected";
  if (m.phase === "closed") return "gone";
  if (slotStart(m.repayFrom) > m.now) return "too-early";
  if (m.defaultFrom - m.now < MARGIN) return "too-late";
  return "built";
}

function expectClaim(m: Model): Outcome {
  if (m.phase === "offer") return "rejected";
  if (m.phase === "closed") return "gone";
  return slotStart(m.defaultFrom) > m.now ? "too-early" : "built";
}

/** Every phase is defined and, unless closed, still has a way out. */
async function assertHasExit(m: Model, chain: Chain): Promise<void> {
  const ctx = chain.context();
  switch (m.phase) {
    case "offer": {
      // The lender can always cancel, expired or not, paused or not.
      const cancel = { ...wallet(lenderAddress), position: chain.position, now: m.now };
      await buildCancelOfferTx(ctx, cancel);
      return;
    }
    case "active": {
      expect(m.repayFrom).toBeLessThan(m.defaultFrom);
      const at = Math.max(m.now, slotStart(m.defaultFrom));
      const claim = { ...wallet(lenderAddress), position: chain.position, now: at };
      await buildClaimDefaultTx(ctx, claim);
      return;
    }
    case "closed":
      expect(chain.live.some(holdsPosition)).toBe(false);
      return;
  }
}

type Cmd = fc.AsyncCommand<Model, Chain>;

class Wait implements Cmd {
  constructor(readonly ms: number) {}
  check = () => true;
  async run(m: Model, chain: Chain) {
    m.now += this.ms;
    await assertHasExit(m, chain);
  }
  toString = () => `Wait(${String(this.ms)})`;
}

class ChangeSettings implements Cmd {
  constructor(readonly change: Pick<ProtocolSettings, "repayWindowMs" | "graceMs" | "paused">) {}
  check = () => true;
  async run(m: Model, chain: Chain) {
    m.settings = { ...m.settings, ...this.change, version: m.settings.version + 1 };
    chain.apply(holdsSettings, [settingsUtxo(m.settings, 1n, chain.nextRef())]);
    await assertHasExit(m, chain);
  }
  toString = () => `ChangeSettings(${JSON.stringify(this.change)})`;
}

class Accept implements Cmd {
  check = () => true;
  async run(m: Model, chain: Chain) {
    const expected = expectAccept(m);
    const input = { ...wallet(borrowerAddress), position: chain.offer, maxFee: 0n, now: m.now };
    const { outcome, value } = await outcomeOf(() => buildAcceptOfferTx(chain.context(), input));
    if (expected === "built" && outcome === "built" && value !== undefined) {
      const loan = value.outputs.find((o) => o.label === "loan");
      if (loan?.datum?.type !== "inline") throw new Error("no loan output");
      const datum = decodePositionDatum(parseDatum(loan.datum.data.content));
      if (datum.kind !== "active") throw new Error("the loan is not Active");
      const openedAt = timeAt(network, value.validity?.invalidHereafter ?? 0);
      Object.assign(m, { repayFrom: datum.repayFrom, defaultFrom: datum.defaultFrom });
      expect(isOrdered(m, openedAt)).toBe(true);
      expect(openedAt).toBeLessThanOrEqual(m.expiresAt);
      const active = utxo(
        chain.nextRef(),
        bech32Address({ type: "script", hash: scriptHash }, terms.lenderStake),
        { lovelace: terms.collateralLovelace + reserve, [scriptHash + name]: 1n },
        encodeActiveDatum(datum),
      );
      chain.apply(holdsPosition, [active]);
      chain.position = decoded(active);
      m.phase = "active";
    }
    // Once taken or closed, the stale offer view is reported gone.
    expect(outcome).toBe(expected);
    reached.add(`accept:${outcome}`);
    await assertHasExit(m, chain);
  }
  toString = () => "Accept";
}

class Cancel implements Cmd {
  check = () => true;
  async run(m: Model, chain: Chain) {
    const input = { ...wallet(lenderAddress), position: chain.offer, now: m.now };
    const { outcome } = await outcomeOf(() => buildCancelOfferTx(chain.context(), input));
    const expected: Outcome = m.phase === "offer" ? "built" : "gone";
    expect(outcome).toBe(expected);
    reached.add(`cancel:${outcome}`);
    if (outcome === "built") close(m, chain);
    await assertHasExit(m, chain);
  }
  toString = () => "Cancel";
}

function close(m: Model, chain: Chain): void {
  chain.apply(holdsPosition, []);
  m.phase = "closed";
}

class Close implements Cmd {
  constructor(
    readonly kind: "repay" | "claim",
    readonly build: (ctx: YieldLoanContext, input: PositionInput) => Promise<unknown>,
    readonly expected: (m: Model) => Outcome,
  ) {}
  check = () => true;
  async run(m: Model, chain: Chain) {
    const who = this.kind === "repay" ? borrowerAddress : lenderAddress;
    const input = { ...wallet(who), position: chain.position, now: m.now };
    const { outcome } = await outcomeOf(() => this.build(chain.context(), input));
    expect(outcome).toBe(this.expected(m));
    reached.add(`${this.kind}:${outcome}`);
    if (outcome === "built") close(m, chain);
    await assertHasExit(m, chain);
  }
  toString = () => (this.kind === "repay" ? "Repay" : "Claim");
}

/** Mostly sane values, sometimes an admin typo past the valid ranges. */
const mostly = (sane: fc.Arbitrary<number>, any: fc.Arbitrary<number>) =>
  fc.oneof({ weight: 3, arbitrary: sane }, { weight: 1, arbitrary: any });

// Integers lean small, so long steps are drawn on purpose to reach the windows.
const wait = fc
  .oneof(fc.integer({ min: 1, max: 400_000 }), fc.constantFrom(30_000, 120_000, 300_000))
  .map((ms) => new Wait(ms));
const repay = fc.constant(new Close("repay", buildRepayTx, expectRepay));
const claim = fc.constant(new Close("claim", buildClaimDefaultTx, expectClaim));

const commands = [
  wait,
  wait,
  fc
    .record({
      repayWindowMs: mostly(
        fc.integer({ min: 1, max: 200_000 }),
        fc.integer({ min: -60_000, max: 400_000 }),
      ),
      graceMs: mostly(
        fc.integer({ min: 0, max: 120_000 }),
        fc.integer({ min: -400_000, max: 120_000 }),
      ),
      paused: fc.constantFrom(false, false, false, true),
    })
    .map((change) => new ChangeSettings(change)),
  fc.constant(new Accept()),
  fc.constant(new Cancel()),
  repay,
  repay,
  claim,
];

describe("the builders' state machine", () => {
  it("predicts every builder's outcome, and every reachable phase has an exit", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 900_000 }),
        fc.commands(commands, { maxCommands: 20 }),
        async (expiresIn, cmds) => {
          const expiresAt = NOW + expiresIn;
          const offer = utxo(
            { txHash: hash32("0f"), outputIndex: 0 },
            testDeployment.yieldloan.address,
            { lovelace: reserve, [scriptHash + name]: 1n, [principalUnit]: terms.principalAmount },
            encodeOfferDatum(terms, expiresAt),
          );
          const model: Model = {
            now: NOW,
            phase: "offer",
            expiresAt,
            settings: initialSettings,
            repayFrom: 0,
            defaultFrom: 0,
          };
          await fc.asyncModelRun(() => ({ model, real: new Chain(offer) }), cmds);
        },
      ),
      { numRuns: 100, seed: 42 },
    );
    expect([...reached].sort()).toEqual(
      expect.arrayContaining([
        "accept:built",
        "accept:gone",
        "accept:rejected",
        "accept:too-late",
        "cancel:built",
        "cancel:gone",
        "claim:built",
        "claim:too-early",
        "repay:built",
        "repay:gone",
        "repay:too-early",
        "repay:too-late",
      ]),
    );
  }, 120_000);
});
