// Node-side support for the e2e specs: the demo config, the REST client, and each spec's own
// wallets on the devnet. Fixtures (offers with 2 to 3 minute terms, loans taken before a
// test) go through the SDK, as INTERFACES.md section 6 says; what a user does in a test goes
// through the browser (ui.ts).
import { randomInt } from "node:crypto";

import type { YaciProvider } from "@meshsdk/core";

import { performStep, type Actor, type Deps } from "../src/act.js";
import { api, type PositionView } from "../src/api.js";
import { devnetProvider, openWallet, unitOf } from "../src/chain.js";
import { demoConfig } from "../src/config.js";
import { readDeployment } from "../src/deployments.js";
import { writeTarget, readTarget } from "../src/price-keeper.js";
import type { EndKind } from "../src/api.js";
import type { Scenario, StepKind } from "../src/scenarios.js";
import { loadSdk, type DRep } from "../src/sdk.js";
import { allWallets, e2eLabel, walletByLabel, type E2eSpec } from "../src/wallets.js";

export const cfg = demoConfig();
export const rest = api(cfg.backendUrl);
export const MINUTE = 60_000;
export const ADA = 1_000_000n;

export type Who = "lender" | "borrower" | "borrower 2" | "buyer";

/** A whole tUSDC amount in [min, min + 50) for one test, so its offer can be told apart. */
export const uniqueAmount = (min: number): number => min + randomInt(50);

export interface OfferOpts {
  amountUsdc?: number;
  ratioBps?: number;
  termMs?: number;
  end?: EndKind;
  /** KeepLending: `until = now + keepLendingMs`. */
  keepLendingMs?: number;
  proceedsTo?: Who | null;
  rewardsTo?: Who | null;
  expiresInMs?: number;
}

export class SpecChain {
  private constructor(
    readonly spec: E2eSpec,
    readonly deps: Deps,
  ) {}

  static async open(spec: E2eSpec): Promise<SpecChain> {
    const provider = devnetProvider(cfg);
    const deployment = readDeployment(cfg.deploymentFile, "devnet");
    const wallets = allWallets(cfg.walletNamespace, true);
    const actors = new Map<string, Actor>();
    for (const who of [
      "lender",
      "borrower",
      "buyer",
      ...(spec === "edge" ? ["borrower 2"] : []),
    ] as Who[]) {
      const w = walletByLabel(wallets, e2eLabel(spec, who));
      const wallet = await openWallet(w.words, provider);
      actors.set(w.label, { label: w.label, wallet, address: await wallet.getChangeAddress() });
    }
    const pools = (await (await fetch(`${cfg.backendUrl}/api/pools`)).json()) as {
      pools: { id: string }[];
    };
    const pool = pools.pools[0]?.id;
    if (pool === undefined) throw new Error("no stake pool on the devnet");
    return new SpecChain(spec, { sdk: await loadSdk(cfg), provider, deployment, pool, actors });
  }

  label(who: Who): string {
    return e2eLabel(this.spec, who);
  }

  address(who: Who): string {
    const a = this.deps.actors.get(this.label(who));
    if (a === undefined) throw new Error(`no ${who} wallet in ${this.spec}`);
    return a.address;
  }

  get provider(): YaciProvider {
    return this.deps.provider;
  }

  get principalUnit(): string {
    return this.deps.deployment.principal.policyId + this.deps.deployment.principal.assetName;
  }

  /** An ad-hoc scenario for performStep (the catalogue's are for the seeded demo). */
  private scenario(o: OfferOpts, borrower: Who = "borrower"): Scenario {
    const end = o.end ?? "payBack";
    return {
      id: `e2e-${this.spec}`,
      story: "",
      lender: this.label("lender"),
      borrower: this.label(borrower),
      buyer: this.label("buyer"),
      amountUsdc: o.amountUsdc ?? uniqueAmount(10),
      ratioBps: o.ratioBps ?? 30_000,
      termMs: o.termMs ?? 2 * MINUTE,
      end,
      keepLendingMs: end === "keepLending" ? (o.keepLendingMs ?? 60 * MINUTE) : null,
      proceedsTo:
        o.proceedsTo === undefined || o.proceedsTo === null ? null : this.label(o.proceedsTo),
      rewardsTo: o.rewardsTo === undefined || o.rewardsTo === null ? null : this.label(o.rewardsTo),
      noticeBy: null,
      path: [],
      expect: { state: "offer", phases: ["waiting"] },
    };
  }

  /** The lender posts an offer through the SDK; returns its position id once indexed. */
  async offer(o: OfferOpts = {}): Promise<string> {
    const s = this.scenario(o);
    const expiresAt = o.expiresInMs === undefined ? undefined : Date.now() + o.expiresInMs;
    const { positionId } = await performStep(this.deps, s, "create", s.lender, null, {
      ...(expiresAt === undefined ? {} : { expiresAt }),
    });
    await waitFor(positionId, (v) => v?.state === "offer", MINUTE, "the new offer to be indexed");
    return positionId;
  }

  /** A step on an existing position, by one of this spec's wallets. */
  async step(
    id: string,
    step: Exclude<StepKind, "create">,
    who: Who,
    drep: DRep | null = null,
  ): Promise<PositionView> {
    const before = await rest.position(id);
    if (before === null) throw new Error(`position ${id} is not indexed`);
    const s = this.scenario(
      { end: before.terms.end.kind },
      who === "borrower 2" ? "borrower 2" : "borrower",
    );
    const { txHash } = await performStep(this.deps, s, step, this.label(who), before, { drep });
    if (step === "transfer-lender") {
      const to = this.address("buyer");
      return waitFor(
        id,
        (v) => v?.holders.lender === to,
        MINUTE,
        "the lender token transfer to be indexed",
      );
    }
    return waitFor(
      id,
      (v) => v?.utxo?.txHash === txHash || v?.state === "closed",
      MINUTE,
      `${step} to be indexed`,
    );
  }

  /** An offer taken by this spec's borrower: the usual start of a loan test. */
  async loan(o: OfferOpts = {}, who: Who = "borrower"): Promise<PositionView> {
    const id = await this.offer(o);
    return this.step(id, "take", who);
  }

  async usdc(who: Who): Promise<bigint> {
    const utxos = await this.provider.fetchAddressUTxOs(this.address(who));
    return utxos.reduce((s, u) => s + unitOf(u, this.principalUnit), 0n);
  }

  async lovelace(who: Who): Promise<bigint> {
    const utxos = await this.provider.fetchAddressUTxOs(this.address(who));
    return utxos.reduce((s, u) => s + unitOf(u, "lovelace"), 0n);
  }

  async holds(who: Who, unit: string): Promise<boolean> {
    const utxos = await this.provider.fetchAddressUTxOs(this.address(who));
    return utxos.some((u) => unitOf(u, unit) > 0n);
  }
}

/** Polls `GET /api/positions/:id` until `ok`; throws with the last state on timeout. */
export async function waitFor(
  id: string,
  ok: (v: PositionView | null) => boolean,
  timeoutMs: number,
  what: string,
): Promise<PositionView> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const last = await rest.position(id);
    if (ok(last) && last !== null) return last;
    if (Date.now() > deadline) {
      throw new Error(
        `timed out waiting for ${what}: ${last === null ? "not found" : `${last.state}/${last.phase}`}`,
      );
    }
    await new Promise((done) => setTimeout(done, 3_000));
  }
}

/** Waits until a loan is in one of `phases` (the clock moves it). */
export const waitPhase = (id: string, phases: PositionView["phase"][], timeoutMs: number) =>
  waitFor(
    id,
    (v) => v !== null && phases.includes(v.phase),
    timeoutMs,
    `phase ${phases.join(" or ")}`,
  );

/** The price keeper (side profile) owns the price record; the main profile's backend updater does. */
export const priceControlled = cfg.profile === "side";

/** Asks the keeper for a price and waits until the backend serves it fresh. */
export async function setPrice(usd: number): Promise<void> {
  if (!priceControlled) throw new Error("setting the price needs the side profile's keeper");
  writeTarget(cfg, { usd, stale: false });
  const decimals = 6;
  const want = BigInt(Math.round(usd * 10 ** decimals * 1_000));
  const deadline = Date.now() + 2 * MINUTE;
  for (;;) {
    const p = await rest.price();
    if (p !== null && p.fresh && BigInt(p.num) * 1_000n === want * BigInt(p.den)) return;
    if (Date.now() > deadline) throw new Error(`the keeper did not publish $${String(usd)}`);
    await new Promise((done) => setTimeout(done, 3_000));
  }
}

/** EC-01: a stale price record until `freshPrice` (keeper only). */
export async function stalePrice(): Promise<void> {
  if (!priceControlled) throw new Error("a stale price needs the side profile's keeper");
  writeTarget(cfg, { ...readTarget(cfg), stale: true });
  const deadline = Date.now() + 2 * MINUTE;
  while ((await rest.price())?.fresh !== false) {
    if (Date.now() > deadline) throw new Error("the keeper did not publish a stale price");
    await new Promise((done) => setTimeout(done, 3_000));
  }
}

export async function freshPrice(): Promise<void> {
  writeTarget(cfg, { ...readTarget(cfg), stale: false });
  const deadline = Date.now() + 2 * MINUTE;
  while ((await rest.price())?.fresh !== true) {
    if (Date.now() > deadline) throw new Error("the keeper did not refresh the price");
    await new Promise((done) => setTimeout(done, 3_000));
  }
}
