// Plutus data helpers. Encoding produces Mesh `Data`; decoding reads the JSON
// form `deserializeDatum` returns and throws `DataError` on any other shape,
// so callers can treat a malformed datum as "not a position".
import {
  deserializeAddress,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
  type Data,
} from "@meshsdk/core";

import type { AssetId, Credential } from "./types.js";

export class DataError extends Error {}

/**
 * Why the SDK refuses to build:
 * - `rejected`: a protocol rule is broken; building again will not help;
 * - `gone`: the position was already taken, cancelled or closed on chain;
 * - `too-early`: the action opens at `retryAt` (POSIX ms);
 * - `too-late`: the deadline passed, or is too close to sign and submit in time.
 */
export type YieldLoanErrorReason = "rejected" | "gone" | "too-early" | "too-late";

/** A transaction the SDK refuses to build, with the reason in plain words. */
export class YieldLoanError extends Error {
  constructor(
    message: string,
    readonly reason: YieldLoanErrorReason = "rejected",
    /** For `too-early`: when the action becomes possible. */
    readonly retryAt: number | null = null,
  ) {
    super(message);
  }
}

export type PlutusJson =
  | { constructor: bigint | number; fields: PlutusJson[] }
  | { bytes: string }
  | { int: bigint | number }
  | { list: PlutusJson[] }
  | { map: { k: PlutusJson; v: PlutusJson }[] };

/** Every test network address, devnet included, has network id 0. */
const TESTNET_ID = 0;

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
  if (!("fields" in data) || Number(data.constructor) !== index) {
    throw new DataError(`expected constructor ${String(index)}`);
  }
  if (!Array.isArray(data.fields) || data.fields.length !== arity) {
    throw new DataError(`constructor ${String(index)}: expected ${String(arity)} fields`);
  }
  return data.fields;
}

/** The constructor index and fields of any constructor. */
export function anyConstr(data: PlutusJson): { index: number; fields: PlutusJson[] } {
  if (!("fields" in data) || !Array.isArray(data.fields)) {
    throw new DataError("expected a constructor");
  }
  return { index: Number(data.constructor), fields: data.fields };
}

export function int(data: PlutusJson | undefined): bigint {
  if (data === undefined || !("int" in data)) throw new DataError("expected an integer");
  return BigInt(data.int);
}

export function bytes(data: PlutusJson | undefined, length?: number): string {
  if (data === undefined || !("bytes" in data) || typeof data.bytes !== "string") {
    throw new DataError("expected bytes");
  }
  if (length !== undefined && data.bytes.length !== length * 2) {
    throw new DataError(`expected ${String(length)} bytes`);
  }
  return data.bytes;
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

// Credential: VerificationKey 0, Script 1 (INTERFACES.md section 1).
export function encodeCredential(credential: Credential): Data {
  return mConStr(credential.type === "key" ? 0 : 1, [credential.hash]);
}

export function decodeCredential(data: PlutusJson): Credential {
  const { index, fields } = anyConstr(data);
  if ((index !== 0 && index !== 1) || fields.length !== 1) {
    throw new DataError("expected a credential");
  }
  return { type: index === 0 ? "key" : "script", hash: bytes(fields[0], 28) };
}

export function encodeAsset(asset: AssetId): Data {
  return mConStr0([asset.policyId, asset.assetName]);
}

export function decodeAsset(data: PlutusJson): AssetId {
  const fields = constr(data, 0, 2);
  return { policyId: bytes(fields[0]), assetName: bytes(fields[1]) };
}

export function decodeBool(data: PlutusJson): boolean {
  const { index, fields } = anyConstr(data);
  if ((index !== 0 && index !== 1) || fields.length !== 0) throw new DataError("expected a Bool");
  return index === 1;
}

/** The payment and stake credentials of a Shelley address in bech32. */
export function addressCredentials(address: string): {
  payment: Credential;
  stake: Credential | null;
} {
  const parts = deserializeAddress(address);
  const payment: Credential = parts.pubKeyHash
    ? { type: "key", hash: parts.pubKeyHash }
    : { type: "script", hash: parts.scriptHash };
  if (!payment.hash) throw new DataError(`address has no payment credential: ${address}`);
  if (parts.stakeCredentialHash)
    return { payment, stake: { type: "key", hash: parts.stakeCredentialHash } };
  if (parts.stakeScriptCredentialHash) {
    return { payment, stake: { type: "script", hash: parts.stakeScriptCredentialHash } };
  }
  return { payment, stake: null };
}

// Address = Constr0 [payment, Option<StakeCredential>]; Some 0, None 1; Inline 0.
export function encodeAddress(address: string): Data {
  const { payment, stake } = addressCredentials(address);
  const stakeData = stake === null ? mConStr1([]) : mConStr0([mConStr0([encodeCredential(stake)])]);
  return mConStr0([encodeCredential(payment), stakeData]);
}

export function decodeAddress(data: PlutusJson): string {
  const fields = constr(data, 0, 2);
  const payment = decodeCredential(field(fields, 0));
  const option = anyConstr(field(fields, 1));
  let stake: Credential | null = null;
  if (option.index === 0 && option.fields.length === 1) {
    const inline = constr(field(option.fields, 0), 0, 1);
    stake = decodeCredential(field(inline, 0));
  } else if (option.index !== 1 || option.fields.length !== 0) {
    throw new DataError("unsupported stake credential (pointer)");
  }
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
