import { bech32 } from "@scure/base";

export type CredentialType = "key" | "script";
export interface Credential {
  type: CredentialType;
  hash: string;
}

export interface ParsedAddress {
  payment: Credential | null;
  stake: Credential | null;
  testnet: boolean;
}

const BECH32_LIMIT = 200;
const HASH_BYTES = 28;
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** Decodes a Shelley bech32 address (CIP-19 header types 0-7 and 14-15). Null when it isn't one. */
export function parseAddress(address: string): ParsedAddress | null {
  const decoded = bech32.decodeUnsafe(address, BECH32_LIMIT);
  if (!decoded) return null;
  const bytes = bech32.fromWordsUnsafe(decoded.words);
  if (!bytes || bytes.length < 1 + HASH_BYTES) return null;
  const header = bytes[0] ?? 0;
  const kind = header >> 4;
  const testnet = (header & 0x0f) === 0;
  const first = { hash: toHex(bytes.subarray(1, 1 + HASH_BYTES)) };
  const second = () =>
    bytes.length === 1 + 2 * HASH_BYTES ? toHex(bytes.subarray(1 + HASH_BYTES)) : null;
  const cred = (script: boolean, hash: string): Credential => ({
    type: script ? "script" : "key",
    hash,
  });

  if (kind <= 3) {
    const stakeHash = second();
    if (stakeHash === null) return null;
    return {
      payment: cred((kind & 1) === 1, first.hash),
      stake: cred((kind & 2) === 2, stakeHash),
      testnet,
    };
  }
  if (kind <= 7) {
    return { payment: cred((kind & 1) === 1, first.hash), stake: null, testnet };
  }
  if (kind === 14 || kind === 15) {
    if (bytes.length !== 1 + HASH_BYTES) return null;
    return { payment: null, stake: cred(kind === 15, first.hash), testnet };
  }
  return null;
}

/** The reward address of a stake credential on a test network (CIP-19 types 14 and 15). */
export function stakeAddress(cred: Credential): string {
  const header = cred.type === "key" ? 0xe0 : 0xf0;
  const bytes = Uint8Array.from([header, ...Buffer.from(cred.hash, "hex")]);
  return bech32.encode("stake_test", bech32.toWords(bytes), BECH32_LIMIT);
}

/** CIP-5 bech32 of a script payment credential; Blockfrost accepts it in place of an address. */
export function scriptCredential(scriptHash: string): string {
  return bech32.encode("script", bech32.toWords(Buffer.from(scriptHash, "hex")), BECH32_LIMIT);
}

/**
 * A YieldLoan address on a test network (CIP-19): enterprise (type 7) for offers, base with the
 * lender's stake credential (type 1 or 3) for loans.
 */
export function scriptAddress(scriptHash: string, stake: Credential | null): string {
  const payment = Buffer.from(scriptHash, "hex");
  if (stake === null) {
    return bech32.encode(
      "addr_test",
      bech32.toWords(Uint8Array.from([0x70, ...payment])),
      BECH32_LIMIT,
    );
  }
  const header = stake.type === "key" ? 0x10 : 0x30;
  const bytes = Uint8Array.from([header, ...payment, ...Buffer.from(stake.hash, "hex")]);
  return bech32.encode("addr_test", bech32.toWords(bytes), BECH32_LIMIT);
}
