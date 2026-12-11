// The slice of Node's `crypto` that Mesh calls in the browser: the PBKDF2 of a
// wallet's root key (core-cst) and nanoid's random fill. Aliased in vite.config.ts.
import { Buffer } from "buffer";
import { pbkdf2 } from "@noble/hashes/pbkdf2";
import { sha256, sha512 } from "@noble/hashes/sha2";

type Bytes = string | Uint8Array;
// A plain Uint8Array copy: @noble/hashes rejects Buffer subclasses from another realm.
const bytes = (value: Bytes): Uint8Array =>
  typeof value === "string"
    ? new TextEncoder().encode(value)
    : Uint8Array.from(value);

const DIGESTS = { sha256, sha512 } as const;

export function pbkdf2Sync(
  password: Bytes,
  salt: Bytes,
  iterations: number,
  keylen: number,
  digest: string,
): Buffer {
  const hash = DIGESTS[digest as keyof typeof DIGESTS] as
    (typeof DIGESTS)[keyof typeof DIGESTS] | undefined;
  if (hash === undefined)
    throw new Error(`pbkdf2Sync: unsupported digest ${digest}`);
  return Buffer.from(
    pbkdf2(hash, bytes(password), bytes(salt), {
      c: iterations,
      dkLen: keylen,
    }),
  );
}

/** Web Crypto fills at most 65,536 bytes a call. */
export function randomFillSync<T extends Uint8Array>(target: T): T {
  for (let i = 0; i < target.length; i += 65_536) {
    // Web Crypto never takes a shared buffer, and nothing here passes one.
    const chunk = target.subarray(i, i + 65_536) as Uint8Array<ArrayBuffer>;
    globalThis.crypto.getRandomValues(chunk);
  }
  return target;
}

export const randomBytes = (size: number): Buffer =>
  randomFillSync(Buffer.alloc(size));

export default { pbkdf2Sync, randomFillSync, randomBytes };
