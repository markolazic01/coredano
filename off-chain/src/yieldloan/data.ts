// Plutus data helpers in Mesh's JSON form ({ constructor, fields } / { bytes } /
// { int } / { list } / { map }). Decoders throw `DataError` on any other shape,
// so callers can treat a malformed datum as "not a position". Every test
// network (devnet, preview, preprod) has network id 0.
import {
  deserializeAddress,
  deserializeDatum,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
  serializeData,
} from "@meshsdk/core";

import { DataError } from "./errors.js";
import type { AssetId, Credential, Hex } from "./types.js";

export type PlutusJson =
  | { constructor: bigint | number; fields: PlutusJson[] }
  | { bytes: string }
  | { int: bigint | number }
  | { list: PlutusJson[] }
  | { map: { k: PlutusJson; v: PlutusJson }[] };

/** Plutus data as Mesh builders take it. */
export const builderData = (json: PlutusJson): { type: "JSON"; content: PlutusJson } => ({
  type: "JSON",
  content: json,
});

/** The CBOR (hex) of Plutus data, as `serialiseData` writes it on-chain. */
export const cborOf = (json: PlutusJson): Hex => serializeData(json, "JSON");

export const con = (index: number, fields: PlutusJson[] = []): PlutusJson => ({
  constructor: index,
  fields,
});
export const b = (hex: Hex): PlutusJson => ({ bytes: hex });
export const i = (n: bigint | number): PlutusJson => ({ int: BigInt(n) });
export const some = (value: PlutusJson): PlutusJson => con(0, [value]);
export const NONE: PlutusJson = con(1);
export const bool = (value: boolean): PlutusJson => con(value ? 1 : 0);

const TESTNET_ID = 0;
const HEX = /^(?:[0-9a-f]{2})*$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Parse inline datum CBOR into Plutus JSON. */
export function parseDatum(cbor: string): PlutusJson {
  try {
    return deserializeDatum<PlutusJson>(cbor);
  } catch (cause) {
    throw new DataError("datum is not Plutus data", { cause });
  }
}

/** The fields of constructor `index`, checking their count. */
export function constr(data: PlutusJson, index: number, arity: number): PlutusJson[] {
  const { index: found, fields } = anyConstr(data);
  if (found !== index) throw new DataError(`expected constructor ${String(index)}`);
  if (fields.length !== arity) {
    throw new DataError(`constructor ${String(index)}: expected ${String(arity)} fields`);
  }
  return fields;
}

/** The constructor index and fields of any constructor. */
export function anyConstr(data: PlutusJson | undefined): { index: number; fields: PlutusJson[] } {
  if (!isObject(data) || !("fields" in data) || !Array.isArray(data.fields)) {
    throw new DataError("expected a constructor");
  }
  return { index: Number(data.constructor), fields: data.fields };
}

export function int(data: PlutusJson | undefined): bigint {
  if (!isObject(data) || !("int" in data)) throw new DataError("expected an integer");
  return BigInt(data.int);
}

export function bytes(data: PlutusJson | undefined, length?: number): Hex {
  if (!isObject(data) || !("bytes" in data) || typeof data.bytes !== "string") {
    throw new DataError("expected bytes");
  }
  const hex = data.bytes.toLowerCase();
  if (!HEX.test(hex)) throw new DataError("expected hex bytes");
  if (length !== undefined && hex.length !== length * 2) {
    throw new DataError(`expected ${String(length)} bytes`);
  }
  return hex;
}

/** A field that must exist; `noUncheckedIndexedAccess` makes the check explicit. */
export function field(fields: PlutusJson[], index: number): PlutusJson {
  const value = fields[index];
  if (!isObject(value)) throw new DataError(`missing field ${String(index)}`);
  return value;
}

/** A POSIX time or duration as a JS number; it must be a safe integer. */
export function safeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new DataError("integer out of range");
  }
  return Number(value);
}

export const num = (fields: PlutusJson[], index: number): number => safeNumber(int(fields[index]));

export function decodeOption<T>(data: PlutusJson, decode: (value: PlutusJson) => T): T | null {
  const { index, fields } = anyConstr(data);
  if (index === 0 && fields.length === 1) return decode(field(fields, 0));
  if (index === 1 && fields.length === 0) return null;
  throw new DataError("expected an Option");
}

export function decodeBool(data: PlutusJson): boolean {
  const { index, fields } = anyConstr(data);
  if ((index !== 0 && index !== 1) || fields.length !== 0) throw new DataError("expected a Bool");
  return index === 1;
}

// Credential: VerificationKey 0, Script 1 (INTERFACES.md section 1.2).
export function encodeCredential(credential: Credential): PlutusJson {
  return con(credential.type === "key" ? 0 : 1, [b(credential.hash)]);
}

export function decodeCredential(data: PlutusJson): Credential {
  const { index, fields } = anyConstr(data);
  if ((index !== 0 && index !== 1) || fields.length !== 1) {
    throw new DataError("expected a credential");
  }
  return { type: index === 0 ? "key" : "script", hash: bytes(fields[0], 28) };
}

export function encodeAsset(asset: AssetId): PlutusJson {
  return con(0, [b(asset.policyId), b(asset.assetName)]);
}

export function decodeAsset(data: PlutusJson): AssetId {
  const fields = constr(data, 0, 2);
  return { policyId: bytes(fields[0]), assetName: bytes(fields[1]) };
}

/** The payment and stake credentials of a Shelley address in bech32; throws `DataError`. */
export function addressCredentials(address: string): {
  payment: Credential;
  stake: Credential | null;
} {
  let parts: ReturnType<typeof deserializeAddress>;
  try {
    parts = deserializeAddress(address);
  } catch (cause) {
    throw new DataError(`not a Shelley address: ${address}`, { cause });
  }
  const payment: Credential = parts.pubKeyHash
    ? { type: "key", hash: parts.pubKeyHash }
    : { type: "script", hash: parts.scriptHash };
  if (!/^[0-9a-f]{56}$/.test(payment.hash)) {
    throw new DataError(`address has no payment credential: ${address}`);
  }
  if (parts.stakeCredentialHash) {
    return { payment, stake: { type: "key", hash: parts.stakeCredentialHash } };
  }
  if (parts.stakeScriptCredentialHash) {
    return { payment, stake: { type: "script", hash: parts.stakeScriptCredentialHash } };
  }
  return { payment, stake: null };
}

// Address = Constr0 [payment, Option<StakeCredential>]; Some 0, None 1; Inline 0.
export function encodeAddress(address: string): PlutusJson {
  if (!address.startsWith("addr_test1")) {
    throw new DataError(`not a test network payment address: ${address}`);
  }
  const { payment, stake } = addressCredentials(address);
  const stakeData = stake === null ? NONE : some(con(0, [encodeCredential(stake)]));
  return con(0, [encodeCredential(payment), stakeData]);
}

export function decodeAddress(data: PlutusJson): string {
  const fields = constr(data, 0, 2);
  const payment = decodeCredential(field(fields, 0));
  const stake = decodeOption(field(fields, 1), (inline) => {
    const { index, fields: inner } = anyConstr(inline);
    if (index !== 0 || inner.length !== 1) {
      throw new DataError("unsupported stake credential (pointer)");
    }
    return decodeCredential(field(inner, 0));
  });
  return bech32Address(payment, stake);
}

/** A testnet address from its credentials. */
export function bech32Address(payment: Credential, stake: Credential | null): string {
  const stakeHash = stake?.hash ?? "";
  const stakeIsScript = stake?.type === "script";
  const plutus =
    payment.type === "key"
      ? pubKeyAddress(payment.hash, stakeHash, stakeIsScript)
      : scriptAddress(payment.hash, stakeHash, stakeIsScript);
  return serializeAddressObj(plutus, TESTNET_ID);
}
