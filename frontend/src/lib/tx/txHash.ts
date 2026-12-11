// The id of a signed transaction, computed locally: blake2b-256 of the body's
// CBOR bytes. With it, a 502 from /api/submit still leaves a hash to look up
// before anyone signs again (TX-4).
import { blake2b } from "@noble/hashes/blake2";

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex))
    throw new Error("not hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++)
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const toHex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** The offset just past the CBOR item that starts at `at`. */
export function skipItem(buf: Uint8Array, at: number): number {
  const byte = buf[at];
  if (byte === undefined) throw new Error("truncated CBOR");
  const major = byte >> 5;
  const info = byte & 31;
  let pos = at + 1;
  let value = 0;
  if (info < 24) value = info;
  else if (info >= 24 && info <= 27) {
    const n = 1 << (info - 24);
    if (pos + n > buf.length) throw new Error("truncated CBOR");
    for (let i = 0; i < n; i++) value = value * 256 + (buf[pos + i] ?? 0);
    pos += n;
  } else if (info !== 31) throw new Error("bad CBOR");
  const indefinite = info === 31;
  const items = (count: number) => {
    for (let i = 0; i < count; i++) pos = skipItem(buf, pos);
  };
  const untilBreak = () => {
    while (buf[pos] !== 0xff) {
      if (pos >= buf.length) throw new Error("truncated CBOR");
      pos = skipItem(buf, pos);
    }
    pos += 1;
  };
  switch (major) {
    case 0:
    case 1:
    case 7:
      if (indefinite && major !== 7) throw new Error("bad CBOR");
      return pos;
    case 2:
    case 3:
      if (indefinite) untilBreak();
      else pos += value;
      break;
    case 4:
      if (indefinite) untilBreak();
      else items(value);
      break;
    case 5:
      if (indefinite) untilBreak();
      else items(value * 2);
      break;
    case 6:
      items(1);
      break;
  }
  if (pos > buf.length) throw new Error("truncated CBOR");
  return pos;
}

/** The transaction id of a signed transaction (CBOR hex); null if it does not parse. */
export function txHashOf(signedTxHex: string): string | null {
  try {
    const buf = hexToBytes(signedTxHex);
    const head = buf[0];
    if (head === undefined || head >> 5 !== 4) return null;
    const bodyStart = 1;
    const bodyEnd = skipItem(buf, bodyStart);
    return toHex(blake2b(buf.slice(bodyStart, bodyEnd), { dkLen: 32 }));
  } catch {
    return null;
  }
}
