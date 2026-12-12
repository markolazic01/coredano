// The devnet harness shared by dn/flows and dn/neg: one deploy of the blueprint
// named by YIELDLOAN_BLUEPRINT (or blueprint/plutus.json), fresh funded wallets,
// and the two ways a transaction is judged (STATE_MACHINES.md 8.9):
//
// - "local": MeshJS's evaluator runs the scripts while building, so a broken
//   transaction fails to build;
// - "node": no evaluation (`evaluator: null`, declared units), so the
//   transaction builds and the node itself must refuse it at submit.
//
// A negative test builds the honest transaction with the SDK, changes one part
// (`BuiltTx.parts`), rebuilds it with `rebuild` and expects both judges to
// refuse it, so a client-side check can never hide a missing on-chain rule.
import { collateral, type MeshWallet, type TxPart, type UTxO } from "@meshsdk/core";
import { deserializeAddress, resolveDataHash } from "@meshsdk/core";
import { expect } from "vitest";

import {
  confirmed,
  connectDeployer,
  deploy,
  TUSDC,
  type Deployer,
} from "../../src/deploy/deploy.js";
import { loadEnv, walletFrom } from "../../src/deploy/env.js";
import { faucet } from "../../src/deploy/faucet.js";
import { newMnemonic } from "../../src/deploy/keygen.js";
import { loadBlueprint } from "../../src/deploy/scripts.js";
import {
  decodeProtocolSettings,
  decodeSettingsDatum,
  encodePositionDatum,
  encodeProtocolSettings,
  encodeSettingsDatum,
} from "../../src/yieldloan/codec.js";
import { cborOf, parseDatum, type PlutusJson } from "../../src/yieldloan/data.js";
import {
  pickCollateral,
  recordFromUsd,
  type BuiltTx,
  type Ctx,
  type Deployment,
  type LoanTerms,
  type PositionDatum,
  type ProtocolSettings,
  type WalletInput,
} from "../../src/yieldloan/index.js";
import { rebuild } from "../../src/yieldloan/tx/common.js";

export const env = loadEnv();
export const devnetUp =
  env.network === "devnet" &&
  env.indexerUrl !== "" &&
  env.yaciAdminUrl !== "" &&
  env.deployerMnemonic.length > 0;

export const ADA = 1_000_000n;
export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Wait until the wall clock passes `t`, plus a little for the tip to follow. */
export const until = async (t: number) => {
  const wait = t - Date.now() + 3_000;
  if (wait > 0) await sleep(wait);
};

export interface Party {
  wallet: MeshWallet;
  address: string;
  keyHash: string;
}

/** A judge: how a transaction's scripts are run (see the file comment). */
export type Mode = "local" | "node";
export const MODES: readonly Mode[] = ["local", "node"];

/** A changed transaction: who pays (and signs), its parts, and anyone else who must sign. */
export interface Attempt {
  payer: Party;
  w: WalletInput;
  parts: TxPart[];
  cosigners?: Party[];
}

export class Devnet {
  deployer!: Deployer;
  deployment!: Deployment;
  /** Local evaluation (the SDK's default). */
  ctx!: Ctx;
  /** No evaluation: every redeemer declares `DECLARED_BUDGET`; the node judges. */
  nodeCtx!: Ctx;
  pool = "";
  /** The protocol admin (Settings): the deployer key. */
  admin!: Party;
  /** The price record's own admin (review 2): a fresh key, never a protocol admin member. */
  priceAdmin!: Party;

  async setUp(): Promise<void> {
    this.deployer = await connectDeployer(env);
    const price = recordFromUsd(0.5, TUSDC.decimals, Date.now() - 30_000);
    const priceWallet = await walletFrom(newMnemonic().split(" "), this.deployer.provider);
    this.deployment = await deploy("devnet", {
      env,
      price,
      blueprint: loadBlueprint(),
      write: false,
      priceSigner: priceWallet,
    });
    this.ctx = { deployment: this.deployment, fetcher: this.deployer.provider, network: "devnet" };
    this.nodeCtx = { ...this.ctx, evaluator: null };
    const response = await fetch(`${env.indexerUrl.replace(/\/+$/, "")}/pools/registrations`);
    const pools = (await response.json()) as { pool_id_bech32: string }[];
    this.pool = pools[0]?.pool_id_bech32 ?? "";
    this.admin = {
      wallet: this.deployer.wallet,
      address: this.deployer.address,
      keyHash: this.deployer.keyHash,
    };
    const priceAddress = await priceWallet.getChangeAddress();
    await faucet(this.deployment, priceAddress, { usdc: 0n, lovelace: 50n * ADA }, this.deployer);
    await faucet(this.deployment, priceAddress, { usdc: 0n, lovelace: 10n * ADA }, this.deployer);
    this.priceAdmin = {
      wallet: priceWallet,
      address: priceAddress,
      keyHash: deserializeAddress(priceAddress).pubKeyHash,
    };
  }

  ctxOf(mode: Mode): Ctx {
    return mode === "local" ? this.ctx : this.nodeCtx;
  }

  /** A fresh wallet with `usdc` tUSDC, `lovelace` and a separate 10 ADA collateral UTxO. */
  async party(usdc: bigint, lovelace: bigint): Promise<Party> {
    const wallet = await walletFrom(newMnemonic().split(" "), this.deployer.provider);
    const address = await wallet.getChangeAddress();
    await faucet(this.deployment, address, { usdc, lovelace }, this.deployer);
    await faucet(this.deployment, address, { usdc: 0n, lovelace: 10n * ADA }, this.deployer);
    return { wallet, address, keyHash: deserializeAddress(address).pubKeyHash };
  }

  async input(p: Party): Promise<WalletInput> {
    const walletUtxos = await this.deployer.provider.fetchAddressUTxOs(p.address);
    return { walletAddress: p.address, walletUtxos, collateralUtxo: pickCollateral(walletUtxos) };
  }

  /** Sign with the payer and every cosigner, submit, wait for the block. */
  async send(p: Party, tx: BuiltTx, cosigners: Party[] = []): Promise<string> {
    let signed = await p.wallet.signTx(tx.cbor, true);
    for (const c of cosigners) signed = await c.wallet.signTx(signed, true);
    const hash = await this.deployer.provider.submitTx(signed);
    await confirmed(this.deployer.provider, hash);
    return hash;
  }

  /** The attempt's parts, rebuilt with the payer's wallet and collateral. */
  async rebuilt(ctx: Ctx, a: Attempt): Promise<BuiltTx> {
    const parts = a.parts.filter((p) => p.kind !== "collateral");
    return rebuild(ctx, a.w, [...parts, collateral({ utxo: a.w.collateralUtxo })], {
      positionId: "",
    });
  }

  /**
   * Both judges refuse: with local evaluation the changed transaction does not build; without
   * evaluation it builds (so it is well-formed) and the node refuses it. `make` builds the honest
   * transaction with the given context and changes it; it must not throw.
   */
  async refusedTwice(make: (ctx: Ctx, mode: Mode) => Promise<Attempt>): Promise<string[]> {
    const reasons: string[] = [];
    for (const mode of MODES) {
      const ctx = this.ctxOf(mode);
      const attempt = await make(ctx, mode);
      if (mode === "local") {
        reasons.push(await rejection(this.rebuilt(ctx, attempt)));
        continue;
      }
      const tx = await this.rebuilt(ctx, attempt);
      reasons.push(await rejection(this.send(attempt.payer, tx, attempt.cosigners)));
    }
    // For the log: why each judge refused (a script failure, not a malformed transaction).
    process.stdout.write(`refused: ${reasons.map((r) => r.slice(0, 160)).join(" | ")}\n`);
    return reasons;
  }

  /** Submit a changed transaction without evaluation and expect the node to accept it. */
  async accepted(a: Attempt): Promise<string> {
    const tx = await this.rebuilt(this.nodeCtx, a);
    return this.send(a.payer, tx, a.cosigners);
  }

  terms(change: Partial<LoanTerms> = {}): LoanTerms {
    return {
      principal: this.deployment.principal,
      principalAmount: 100n * ADA,
      ratioBps: 30_000,
      minCollateralLovelace: 10n * ADA,
      termMs: 120_000,
      end: { kind: "payBack" },
      rewardsTo: null,
      proceedsTo: null,
      ...change,
    };
  }
}

/** The promise must reject; returns the reason (first line), for the log. */
export async function rejection(p: Promise<unknown>): Promise<string> {
  const outcome = await p.then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  expect(outcome, "expected a refusal, the transaction was accepted").not.toBeNull();
  return (outcome ?? "").split("\n")[0] ?? "";
}

// --- Changing parts. Parts are plain data; each helper returns new parts. ---

const labelOf = (p: TxPart): string | undefined => p.label;

export const byLabel =
  (label: string) =>
  (p: TxPart): boolean =>
    labelOf(p) === label;
export const byKind =
  (kind: TxPart["kind"]) =>
  (p: TxPart): boolean =>
    p.kind === kind;
/** A key-witnessed spend: a wallet UTxO such as a token holder's. */
export const keySpend = (p: TxPart): boolean =>
  p.kind === "spend" && (p as { witness: { type: string } }).witness.type !== "plutus";

export const drop = (parts: TxPart[], pred: (p: TxPart) => boolean): TxPart[] => {
  const kept = parts.filter((p) => !pred(p));
  expect(kept.length, "the part to drop was not found").toBeLessThan(parts.length);
  return kept;
};

export function change(
  parts: TxPart[],
  pred: (p: TxPart) => boolean,
  fn: (p: TxPart) => TxPart,
): TxPart[] {
  let found = false;
  const out = parts.map((p) => {
    if (!pred(p)) return p;
    found = true;
    return fn(p);
  });
  expect(found, "the part to change was not found").toBe(true);
  return out;
}

/** Datum and redeemer as the parts hold them: CBOR. */
const cbor = (json: PlutusJson) => ({ type: "CBOR" as const, hex: cborOf(json) });

/** The output labelled `label` with a new inline position datum. */
export const withDatum = (parts: TxPart[], label: string, d: PositionDatum): TxPart[] =>
  change(
    parts,
    (p) => p.kind === "output" && labelOf(p) === label,
    (p) => {
      const o = p as TxPart & { output: Record<string, unknown> };
      return {
        ...o,
        output: { ...o.output, plutus_data: { type: "DATA", value: cbor(encodePositionDatum(d)) } },
      } as TxPart;
    },
  );

/** The mint part with other assets (asset name -> signed quantity). */
export const withMint = (parts: TxPart[], assets: Record<string, bigint>): TxPart[] =>
  change(
    parts,
    byKind("mint"),
    (p) =>
      ({
        ...p,
        assets: Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, v.toString()])),
      }) as TxPart,
  );

/** The output labelled `label` with one asset's quantity set (0 removes it). */
export const withAsset = (
  parts: TxPart[],
  label: string,
  policy: string,
  name: string,
  quantity: bigint,
): TxPart[] =>
  change(
    parts,
    (p) => p.kind === "output" && labelOf(p) === label,
    (p) => {
      const o = p as TxPart & {
        output: { amount: { coin?: string; multiasset?: Record<string, Record<string, string>> } };
      };
      const without = <T>(r: Record<string, T>, key: string) =>
        Object.fromEntries(Object.entries(r).filter(([k]) => k !== key));
      const before = o.output.amount.multiasset ?? {};
      const assets = without(before[policy] ?? {}, name);
      if (quantity !== 0n) assets[name] = quantity.toString();
      const multiasset = without(before, policy);
      if (Object.keys(assets).length > 0) multiasset[policy] = assets;
      return {
        ...o,
        output: { ...o.output, amount: { ...o.output.amount, multiasset } },
      } as TxPart;
    },
  );

/** The output labelled `label` with its lovelace set to `lovelace`. */
export const withLovelace = (parts: TxPart[], label: string, lovelace: bigint): TxPart[] =>
  change(
    parts,
    (p) => p.kind === "output" && labelOf(p) === label,
    (p) => {
      const o = p as TxPart & { output: { amount: Record<string, unknown> } };
      return {
        ...o,
        output: { ...o.output, amount: { ...o.output.amount, coin: lovelace.toString() } },
      } as TxPart;
    },
  );

/** The validity part with other slot bounds (null: open). */
export const withSlots = (
  parts: TxPart[],
  slots: { invalidBefore?: number | null; invalidHereafter?: number | null },
): TxPart[] =>
  change(parts, byKind("validity"), (p) => {
    const v = { ...(p as unknown as Record<string, unknown>) };
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(v)) {
      const slot = slots[key as keyof typeof slots];
      if (slot === undefined) out[key] = value;
      else if (slot !== null) out[key] = String(slot);
    }
    for (const key of ["invalidBefore", "invalidHereafter"] as const) {
      const slot = slots[key];
      if (slot !== undefined && slot !== null) out[key] = String(slot);
    }
    return out as unknown as TxPart;
  });

export const slotOf = (parts: TxPart[], key: "invalidBefore" | "invalidHereafter"): number => {
  const v = parts.find(byKind("validity")) as unknown as Record<string, string> | undefined;
  const slot = v?.[key];
  if (slot === undefined) throw new Error(`no ${key}`);
  return Number(slot);
};

/** A UTxO's value as the SDK's records take it. */
export function valueOf(u: UTxO): Record<string, bigint> {
  const value: Record<string, bigint> = {};
  for (const a of u.output.amount) value[a.unit] = (value[a.unit] ?? 0n) + BigInt(a.quantity);
  return value;
}

/**
 * A client that lies about Settings: the SDK reads `edit(settings)`, so it builds what the real
 * Settings forbid. The transaction still references the real Settings UTxO, which the node reads.
 */
export function lyingSettings(ctx: Ctx, edit: (s: ProtocolSettings) => ProtocolSettings): Ctx {
  const { address } = ctx.deployment.settings;
  const fetcher = new Proxy(ctx.fetcher, {
    get(target, prop, receiver) {
      const real = Reflect.get(target, prop, receiver) as unknown;
      if (typeof real !== "function") return real;
      const bound = (real as (...a: unknown[]) => unknown).bind(target);
      if (prop !== "fetchAddressUTxOs") return bound;
      return async (addr: string, asset?: string) => {
        const utxos = (await bound(addr, asset)) as UTxO[];
        if (addr !== address) return utxos;
        return utxos.map((u) => {
          const d = u.output.plutusData;
          if (d === undefined) return u;
          const settings = decodeProtocolSettings(decodeSettingsDatum(parseDatum(d)).current);
          const json = encodeSettingsDatum(encodeProtocolSettings(edit(settings)));
          const plutusData = cborOf(json);
          const dataHash = resolveDataHash(plutusData, "CBOR");
          return { ...u, output: { ...u.output, plutusData, dataHash } };
        });
      };
    },
  });
  return { ...ctx, fetcher };
}
