// A scenario over the in-memory chain: funded parties, a clock, a fresh price,
// and `act`, which builds a transaction, checks it against the validator mirror
// (test/check.ts) and plays it onto the chain.
import { expect } from "vitest";

import { readPosition } from "../chain.js";
import { stateTokenName } from "../ids.js";
import { stakeScript } from "../scripts.js";
import type { BuiltTx, WalletInput } from "../tx/common.js";
import { buildCreate, buildTake } from "../tx/position.js";
import type { Ctx, DRep, LoanTerms, Position, PriceRecord, ProtocolSettings } from "../types.js";
import { FakeChain } from "./chain.js";
import { Checker } from "./check.js";
import {
  addresses,
  deployment,
  POOL,
  priceAt,
  principalUnit,
  settings as devnetSettings,
  SYSTEM_START,
  terms as defaultTerms,
} from "./fixtures.js";
import { viewOf, type TxView } from "./view.js";

export type Party = "lender" | "borrower" | "keeper" | "other";
export type Action =
  "create" | "take" | "repay" | "claim" | "notice" | "setPayouts" | "close" | "stake";

/** One hour after the fixture's system start, on a slot boundary. */
export const T0 = SYSTEM_START + 3_600_000;

export class Scenario {
  readonly chain: FakeChain;

  constructor(opts: { settings?: Partial<ProtocolSettings>; now?: number } = {}) {
    const now = opts.now ?? T0;
    this.chain = new FakeChain(now, { ...devnetSettings, ...opts.settings }, priceAt(now - 10_000));
    this.chain.fund(addresses.lender, {
      lovelace: 2_000_000_000n,
      [principalUnit]: 10_000_000_000n,
    });
    this.chain.fund(addresses.borrower, {
      lovelace: 5_000_000_000n,
      [principalUnit]: 1_000_000_000n,
    });
    this.chain.fund(addresses.keeper, { lovelace: 100_000_000n });
    this.chain.fund(addresses.other, { lovelace: 100_000_000n });
  }

  get now(): number {
    return this.chain.now;
  }

  get ctx(): Ctx {
    return this.chain.ctx();
  }

  wallet(who: Party): WalletInput {
    return this.chain.wallet(addresses[who]);
  }

  /** Move the clock; the price record is refreshed unless `stalePrice`. */
  advance(ms: number, stalePrice = false): void {
    this.chain.now += ms;
    if (!stalePrice) this.freshPrice();
  }

  freshPrice(num = 500_000n): PriceRecord {
    const p = priceAt(this.now - 10_000, num);
    this.chain.setPrice(p);
    return p;
  }

  setSettings(change: Partial<ProtocolSettings>): void {
    this.chain.setSettings({ ...devnetSettings, ...change });
  }

  async position(id: string): Promise<Position> {
    const p = await readPosition(this.ctx, id);
    if (p === null) throw new Error(`position ${id} is closed`);
    return p;
  }

  /**
   * Build with `build`, check the transaction against the rules of `action` (plus SM-G01, NP-11,
   * NP-12 and the stake script's), and apply it. Returns the transaction and its view.
   */
  async act(
    action: Action,
    id: string | null,
    build: (ctx: Ctx) => Promise<BuiltTx>,
  ): Promise<{ tx: BuiltTx; view: TxView; before: Position | null }> {
    const before = id === null ? null : await readPosition(this.ctx, id);
    const tx = await build(this.ctx);
    const view = viewOf(tx);
    const failed = violations(action, view, before);
    expect(failed, `${action} broke ${failed.join(", ")}`).toEqual([]);
    this.chain.apply(tx);
    return { tx, view, before };
  }

  /** Build without checking or applying: for the negative (mutation) tests. */
  async dry(
    id: string | null,
    build: (ctx: Ctx) => Promise<BuiltTx>,
  ): Promise<{ tx: BuiltTx; view: TxView; before: Position | null }> {
    const before = id === null ? null : await readPosition(this.ctx, id);
    const tx = await build(this.ctx);
    return { tx, view: viewOf(tx), before };
  }

  async create(
    change: Partial<LoanTerms> = {},
    opts: { expiresIn?: number; by?: Party; lenderTokenTo?: string } = {},
  ): Promise<string> {
    const { tx } = await this.act("create", null, (ctx) =>
      buildCreate(ctx, {
        ...this.wallet(opts.by ?? "lender"),
        terms: { ...defaultTerms, ...change },
        expiresAt: this.now + (opts.expiresIn ?? 600_000),
        pool: POOL,
        ...(opts.lenderTokenTo === undefined ? {} : { lenderTokenTo: opts.lenderTokenTo }),
      }),
    );
    return tx.positionId;
  }

  async take(id: string, opts: { by?: Party; drep?: DRep } = {}): Promise<BuiltTx> {
    const { tx } = await this.act("take", id, (ctx) =>
      buildTake(ctx, {
        ...this.wallet(opts.by ?? "borrower"),
        positionId: id,
        ...(opts.drep === undefined ? {} : { drep: opts.drep }),
      }),
    );
    return tx;
  }

  /** A position opened and taken; the clock is right after the Take. */
  async loan(change: Partial<LoanTerms> = {}, drep?: DRep): Promise<string> {
    const id = await this.create(change);
    await this.take(id, drep === undefined ? {} : { drep });
    return id;
  }

  /** Move the clock to `t` (absolute), refreshing the price. */
  at(t: number): void {
    this.advance(t - this.now);
  }

  /** Give the position's stake account a reward balance. */
  reward(id: string, lovelace: bigint): void {
    const account = this.chain.account(rewardAddressFor(id));
    if (!account.registered) throw new Error("the stake account is not registered");
    account.rewards += lovelace;
  }

  stateUnit(id: string): string {
    return deployment.loan.policyId + stateTokenName(id);
  }
}

const rewardAddressFor = (id: string) => stakeScript(deployment, id).rewardAddress;

/** The rules a transaction of `action` breaks, as the validators would see it. */
export function violations(action: Action, view: TxView, before: Position | null): string[] {
  const c = new Checker(deployment, view);
  const failed = c.general();
  if (action === "create") {
    failed.push(...c.create());
    const id = Object.keys(c.policyMint())
      .find((n) => n.startsWith("00"))
      ?.slice(2);
    if (id !== undefined) failed.push(...c.stake(createdPosition(id, view)));
    return failed;
  }
  if (before === null) return [...failed, "no position"];
  if (action === "take") failed.push(...c.take(before));
  if (action === "repay") failed.push(...c.repay(before));
  if (action === "claim") failed.push(...c.claim(before));
  if (action === "notice") failed.push(...c.notice(before));
  if (action === "setPayouts") failed.push(...c.setPayouts(before));
  if (action === "close") failed.push(...c.close(before));
  failed.push(...c.stake(before));
  return failed;
}

/** The position a Create makes, for the stake checks (its terms only matter). */
function createdPosition(id: string, view: TxView): Position {
  const c = new Checker(deployment, view);
  const out = c.loanOutputs()[0];
  return {
    id,
    utxo: out?.input ?? { txHash: "", outputIndex: 0 },
    address: out?.output.address ?? "",
    datum: { state: "offer", terms: defaultTerms, cycle: 0, expiresAt: 0 },
    lovelace: 0n,
    principalHeld: 0n,
    reserveLovelace: 0n,
    units: { state: "", lender: "", borrower: null },
    stake: { scriptHash: "", rewardAddress: "" },
  };
}

export const termsWith = (change: Partial<LoanTerms>): LoanTerms => ({
  ...defaultTerms,
  ...change,
});
