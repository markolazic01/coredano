import {
  collateral,
  minCoin,
  output,
  spend,
  TxBuilder,
  TxBuildError,
  validity,
  type BuiltTx as MeshBuiltTx,
  type NetworkInput,
  type OutputParams,
  type PlutusScriptInput,
  type RedeemerInput,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";

import { networkOf, quantityOf, readPositionUtxo } from "../chain.js";
import { builderData, type PlutusJson } from "../data.js";
import { YieldLoanError } from "../errors.js";
import { phaseOf } from "../time.js";
import type { Ctx, DRep, Hex, Position, Unit } from "../types.js";
import type { Range } from "../validity.js";

export interface WalletInput {
  walletAddress: string;
  walletUtxos: UTxO[];
  /** A pure-ADA UTxO of at least 5 ADA, put up as collateral for the scripts. */
  collateralUtxo: UTxO;
}

/** An unsigned transaction (INTERFACES.md section 3.4). */
export interface BuiltTx {
  cbor: Hex;
  positionId: Hex;
  validFrom: number | null;
  validTo: number | null;
  /** MeshJS's built transaction: outputs with labels, `sign`, `submit` (node and tests). */
  built: MeshBuiltTx;
  /** Additive (dn/neg): the parts built from, collateral included, for `rebuild`. */
  parts?: TxPart[];
}

/** Execution units declared on every redeemer when `ctx.evaluator` is null (the node judges). */
export const DECLARED_BUDGET = { mem: 3_500_000, steps: 2_000_000_000 };
/** The least a collateral UTxO holds (INTERFACES.md section 3.5, `no-collateral-utxo`). */
export const MIN_COLLATERAL_LOVELACE = 5_000_000n;

export const unitOf = (asset: { policyId: string; assetName: string }): Unit =>
  asset.policyId + asset.assetName;

export function redeemer(ctx: Ctx, data: PlutusJson): RedeemerInput {
  return ctx.evaluator === null
    ? { data: builderData(data), exUnits: DECLARED_BUDGET }
    : { data: builderData(data) };
}

export function loanRef(ctx: Ctx): PlutusScriptInput {
  const { referenceScript, scriptHash } = ctx.deployment.loan;
  return { reference: referenceScript, scriptHash, version: "V3" };
}

export const inlineScript = (cbor: Hex): PlutusScriptInput => ({ code: cbor, version: "V3" });

/** MeshJS's form of a DRep. */
export function drepInput(drep: DRep): string {
  if ("alwaysAbstain" in drep) return "alwaysAbstain";
  if ("alwaysNoConfidence" in drep) return "alwaysNoConfidence";
  return drep.dRepId;
}

const sameRef = (a: UTxO, b: UTxO): boolean =>
  a.input.txHash === b.input.txHash && a.input.outputIndex === b.input.outputIndex;

export const spendable = (w: WalletInput): UTxO[] =>
  w.walletUtxos.filter((u) => !sameRef(u, w.collateralUtxo));

export function checkCollateral(w: WalletInput): void {
  const pure = w.collateralUtxo.output.amount.every((a) => a.unit === "lovelace");
  if (!pure || quantityOf(w.collateralUtxo, "lovelace") < MIN_COLLATERAL_LOVELACE) {
    throw new YieldLoanError("no-collateral-utxo", "the collateral UTxO must be 5 ADA, ADA only");
  }
}

/** The smallest pure-ADA UTxO of at least 5 ADA; `no-collateral-utxo` without one. */
export function pickCollateral(utxos: UTxO[]): UTxO {
  const pure = utxos
    .filter((u) => u.output.amount.every((a) => a.unit === "lovelace"))
    .filter((u) => quantityOf(u, "lovelace") >= MIN_COLLATERAL_LOVELACE)
    .sort((a, b) => Number(quantityOf(a, "lovelace") - quantityOf(b, "lovelace")));
  const [first] = pure;
  if (first === undefined) {
    throw new YieldLoanError("no-collateral-utxo", "the wallet has no 5 ADA, ADA-only UTxO");
  }
  return first;
}

/** The wallet UTxO holding `unit`; `not-holder` without one. */
export function holderUtxo(w: WalletInput, unit: Unit, side: "lender" | "borrower"): UTxO {
  const utxo = spendable(w).find((u) => quantityOf(u, unit) > 0n);
  if (utxo === undefined) {
    throw new YieldLoanError("not-holder", `the wallet does not hold the ${side} token`, {
      detail: side,
    });
  }
  return utxo;
}

/** `insufficient-funds` when the wallet's spendable UTxOs hold less than `amount` of `unit`. */
export function checkFunds(w: WalletInput, unit: Unit, amount: bigint, what: string): void {
  const held = spendable(w).reduce((sum, u) => sum + quantityOf(u, unit), 0n);
  if (held < amount) {
    throw new YieldLoanError("insufficient-funds", `the wallet holds ${held.toString()} ${what}`, {
      detail: `${what}: you need ${amount.toString()}`,
    });
  }
}

/** The live position, re-read; `gone` once closed. */
export async function livePosition(ctx: Ctx, id: Hex): Promise<{ position: Position; utxo: UTxO }> {
  const found = await readPositionUtxo(ctx, id);
  if (found === null) {
    throw new YieldLoanError("gone", "the position is closed", { detail: "closed" });
  }
  return found;
}

export function wrongState(position: Position, now: number, action: string): YieldLoanError {
  const phase = phaseOf(position.datum, now);
  return new YieldLoanError("wrong-state", `${action} is not possible while ${phase}`, {
    detail: phase,
  });
}

export function validityPart(range: Range): TxPart[] {
  if (range.invalidBefore === null && range.invalidHereafter === null) return [];
  return [
    validity({
      ...(range.invalidBefore === null ? {} : { invalidBefore: range.invalidBefore }),
      ...(range.invalidHereafter === null ? {} : { invalidHereafter: range.invalidHereafter }),
    }),
  ];
}

export async function minLovelace(ctx: Ctx, params: OutputParams): Promise<bigint> {
  const { coinsPerUtxoSize } = await ctx.fetcher.fetchProtocolParameters(Number.NaN);
  return minCoin(output(params), { coinsPerUtxoSize });
}

/** The least lovelace an output needs, rounded up to a whole ADA. */
export async function minAda(ctx: Ctx, params: OutputParams): Promise<bigint> {
  const needed = await minLovelace(ctx, params);
  return ((needed + 999_999n) / 1_000_000n) * 1_000_000n;
}

function translate(error: unknown): YieldLoanError {
  if (error instanceof YieldLoanError) return error;
  if (error instanceof TxBuildError && /INSUFFICIENT|NOT_ENOUGH/.test(String(error.code))) {
    return new YieldLoanError("insufficient-funds", error.message, {
      detail: "ADA",
      cause: error,
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new YieldLoanError("chain", `the transaction did not build: ${message}`, { cause: error });
}

/** Build with the wallet as payer; its collateral UTxO is put up and never selected. */
export async function build(
  ctx: Ctx,
  w: WalletInput,
  parts: TxPart[],
  meta: {
    positionId: Hex;
    range?: Range;
    network?: NetworkInput;
    scripts?: boolean;
    extraInputs?: UTxO[];
  },
): Promise<BuiltTx> {
  const all = [
    ...parts,
    ...(meta.extraInputs ?? []).map((utxo) => spend.pubKey({ utxo })),
    ...(meta.scripts === false ? [] : [collateral({ utxo: w.collateralUtxo })]),
  ];
  return rebuild(ctx, w, all, meta);
}

/** Build from complete parts (collateral included); exported for dn/neg. */
export async function rebuild(
  ctx: Ctx,
  w: WalletInput,
  all: TxPart[],
  meta: { positionId: Hex; network?: NetworkInput },
): Promise<BuiltTx> {
  try {
    const builder = new TxBuilder({
      network: meta.network ?? (await networkOf(ctx)),
      provider: ctx.fetcher,
      ...(ctx.evaluator === undefined ? {} : { evaluator: ctx.evaluator }),
    });
    const payer = { changeAddress: w.walletAddress, utxos: w.walletUtxos };
    const isCollateral = (u: { txHash: string; outputIndex: number }) =>
      u.txHash === w.collateralUtxo.input.txHash &&
      u.outputIndex === w.collateralUtxo.input.outputIndex;
    // The ledger allows a collateral input to also be a spent input.
    const built = await builder
      .build(all, { payer, canSelect: (u) => !isCollateral(u) })
      .catch(async (error: unknown) => {
        if (!(error instanceof TxBuildError) || error.code !== "INSUFFICIENT_FUNDS") throw error;
        return builder.build(all, { payer });
      });
    return {
      cbor: built.tx,
      positionId: meta.positionId,
      validFrom: built.validity?.from ?? null,
      validTo: built.validity?.until ?? null,
      built,
      parts: all,
    };
  } catch (error) {
    throw translate(error);
  }
}
