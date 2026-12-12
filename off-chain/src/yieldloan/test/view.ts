// A transaction as the validators see it (inputs, reference inputs, outputs,
// mint, certificates, withdrawals, validity), read from a built transaction,
// and mutations of it for the negative tests.
import { toMeshUtxo, type UTxO } from "@meshsdk/core";

import { quantityOf } from "../chain.js";
import type { BuiltTx } from "../tx/common.js";

export interface CertView {
  kind: "register" | "deregister" | "pool" | "vote" | "poolAndVote" | "other";
  hash: string;
  pool?: string;
  drep?: unknown;
}

export interface TxView {
  inputs: UTxO[];
  refInputs: UTxO[];
  outputs: UTxO[];
  /** Net mint per unit (tokens only). */
  mint: Record<string, bigint>;
  certs: CertView[];
  /** Reward address → lovelace. */
  withdrawals: Record<string, bigint>;
  signers: string[];
  validFrom: number | null;
  validTo: number | null;
}

const units = (utxos: UTxO[]): Map<string, bigint> => {
  const sums = new Map<string, bigint>();
  for (const u of utxos) {
    for (const a of u.output.amount) {
      if (a.unit !== "lovelace") sums.set(a.unit, (sums.get(a.unit) ?? 0n) + BigInt(a.quantity));
    }
  }
  return sums;
};

function certKind(type: string): CertView["kind"] {
  if (type === "STAKE_REGISTRATION") return "register";
  if (type === "STAKE_DEREGISTRATION") return "deregister";
  if (type === "STAKE_DELEGATION") return "pool";
  if (type === "VOTE_DELEGATION") return "vote";
  if (type === "STAKE_AND_VOTE_DELEGATION") return "poolAndVote";
  return "other";
}

export function viewOf(tx: BuiltTx): TxView {
  const { built } = tx;
  const inputs = built.inputs.map((u) => toMeshUtxo(u));
  const outputs = built.outputs.map((u) => toMeshUtxo(u));
  const mint: Record<string, bigint> = {};
  const before = units(inputs);
  const after = units(outputs);
  for (const unit of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(unit) ?? 0n) - (before.get(unit) ?? 0n);
    if (delta !== 0n) mint[unit] = delta;
  }
  const certs = (built.prototype.body.certs ?? []).map((c) => {
    const { type, value } = c as unknown as {
      type: string;
      value: { stake_credential?: { value: string }; pool_keyhash?: string; drep?: unknown };
    };
    return {
      kind: certKind(type),
      hash: value.stake_credential?.value ?? "",
      ...(value.pool_keyhash === undefined ? {} : { pool: value.pool_keyhash }),
      ...(value.drep === undefined ? {} : { drep: value.drep }),
    };
  });
  const withdrawals: Record<string, bigint> = {};
  for (const [address, amount] of Object.entries(built.prototype.body.withdrawals ?? {})) {
    withdrawals[address] = BigInt(amount);
  }
  return {
    inputs,
    refInputs: built.referenceInputs.map((u) => toMeshUtxo(u)),
    outputs,
    mint,
    certs,
    withdrawals,
    signers: [...(built.prototype.body.required_signers ?? [])],
    validFrom: built.validity?.from ?? null,
    validTo: built.validity?.until ?? null,
  };
}

/** A copy of a UTxO with its value replaced by `amount` (unit → quantity). */
export function withValue(u: UTxO, amount: Record<string, bigint>): UTxO {
  return {
    input: { ...u.input },
    output: {
      ...u.output,
      amount: Object.entries(amount)
        .filter(([, q]) => q !== 0n)
        .map(([unit, q]) => ({ unit, quantity: q.toString() })),
    },
  };
}

export function valueOf(u: UTxO): Record<string, bigint> {
  const value: Record<string, bigint> = {};
  for (const a of u.output.amount) value[a.unit] = (value[a.unit] ?? 0n) + BigInt(a.quantity);
  return value;
}

/** Replace the outputs matching `pick` with `change(output)`. */
export function mapOutputs(view: TxView, pick: (u: UTxO) => boolean, change: (u: UTxO) => UTxO) {
  return { ...view, outputs: view.outputs.map((u) => (pick(u) ? change(u) : u)) };
}

export const lovelaceOf = (u: UTxO): bigint => quantityOf(u, "lovelace");

/** The view with `unit`'s net mint changed by `delta`. */
export function withMint(view: TxView, unit: string, delta: bigint): TxView {
  const changed = { ...view.mint, [unit]: (view.mint[unit] ?? 0n) + delta };
  const mint = Object.fromEntries(Object.entries(changed).filter(([, q]) => q !== 0n));
  return { ...view, mint };
}

/** A copy of a UTxO with its inline datum replaced. */
export function withDatum(u: UTxO, cbor: string | undefined): UTxO {
  const output = { ...u.output };
  if (cbor === undefined) delete output.plutusData;
  else output.plutusData = cbor;
  return { input: { ...u.input }, output };
}

/** The view with `change` applied to the value of the outputs matching `pick`. */
export function changeValue(
  view: TxView,
  pick: (u: UTxO) => boolean,
  change: (value: Record<string, bigint>) => Record<string, bigint>,
): TxView {
  return mapOutputs(view, pick, (u) => withValue(u, change(valueOf(u))));
}
