// Applying Plutus data parameters to a compiled UPLC program (flat encoding), as Aiken's
// `blueprint apply` does, without re-encoding the program.
//
// Why not MeshJS's `applyParamsToScript`: in MeshJS 2.0.1 it re-encodes every data parameter
// through @harmoniclabs/plutus-data 1.2.6, whose `dataToCbor` calls the older
// `CborBytes(first, rest)` constructor against @harmoniclabs/cbor 1.6.0, which reads `rest` as
// header info: a byte string longer than 64 bytes keeps only its first 64. The loan validator's
// stake template prefix is about 2.9 KB, so the deployed script held a cut template and every
// Create failed SM-C05 on chain. Here the program's own bits are kept as they are, and each
// parameter is appended from its CBOR exactly as given.
//
// Flat (Plutus Core spec, appendix C): a program is three naturals (the version), a term, then a
// filler `0* 1` up to a byte boundary. `Apply` is the 4-bit tag 3 followed by the function and the
// argument, so applying `p1..pn` to `body` is `0011` n times, `body`, then each argument.
import { DataError } from "./errors.js";

type Hex = string;

/**
 * Reads flat bits and copies each one to `sink`, except fillers: the sink writes its own, since
 * a filler's length depends on where it falls and applying parameters shifts the program.
 */
class BitReader {
  pos = 0;
  constructor(
    private readonly bytes: Uint8Array,
    private readonly sink: BitWriter,
  ) {}

  bit(): number {
    const byte = this.bytes[this.pos >> 3];
    if (byte === undefined) throw new DataError("flat: the program ends early");
    const b = (byte >> (7 - (this.pos & 7))) & 1;
    this.pos += 1;
    this.sink.bit(b);
    return b;
  }

  private quiet(): number {
    const byte = this.bytes[this.pos >> 3];
    if (byte === undefined) throw new DataError("flat: the program ends early");
    const b = (byte >> (7 - (this.pos & 7))) & 1;
    this.pos += 1;
    return b;
  }

  bits(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | this.bit();
    return v;
  }

  /** A flat natural: 8-bit groups, a continuation bit then 7 data bits (only skipped here). */
  natural(): void {
    while (this.bits(8) & 0x80) {
      /* more groups */
    }
  }

  /** Reads a filler without copying it; `rewrite` lets the sink write its own. */
  filler(rewrite = true): void {
    while (this.quiet() === 0) {
      /* zeros up to the closing 1 */
    }
    if (this.pos & 7) throw new DataError("flat: a filler that does not end on a byte");
    if (rewrite) this.sink.filler();
  }

  /** A byte string: filler, then chunks `len bytes...` ending with a zero length. */
  byteString(): void {
    this.filler();
    for (;;) {
      const len = this.bits(8);
      if (len === 0) return;
      for (let k = 0; k < len; k++) this.bits(8);
    }
  }

  /** A flat list: `1 item` per element, then `0`. */
  list(item: () => void): void {
    while (this.bit() === 1) item();
  }
}

type Type =
  | { k: "int" | "bytes" | "string" | "unit" | "bool" | "data" }
  | { k: "list"; of: Type }
  | { k: "pair"; a: Type; b: Type };

function typeOf(tags: number[]): Type {
  const next = (): Type => {
    const t = tags.shift();
    if (t === undefined) throw new DataError("flat: a constant type ends early");
    switch (t) {
      case 0:
        return { k: "int" };
      case 1:
        return { k: "bytes" };
      case 2:
        return { k: "string" };
      case 3:
        return { k: "unit" };
      case 4:
        return { k: "bool" };
      case 8:
        return { k: "data" };
      case 7: {
        const f = tags.shift();
        if (f === 5) return { k: "list", of: next() };
        if (f === 7 && tags.shift() === 6) {
          const a = next();
          return { k: "pair", a, b: next() };
        }
        throw new DataError("flat: an unknown type application");
      }
      default:
        throw new DataError(`flat: constant type ${String(t)} is not supported`);
    }
  };
  return next();
}

function skipValue(r: BitReader, t: Type): void {
  switch (t.k) {
    case "int":
      r.natural();
      return;
    case "bytes":
    case "string":
    case "data":
      r.byteString();
      return;
    case "unit":
      return;
    case "bool":
      r.bit();
      return;
    case "list":
      r.list(() => {
        skipValue(r, t.of);
      });
      return;
    case "pair":
      skipValue(r, t.a);
      skipValue(r, t.b);
      return;
  }
}

function skipTerm(r: BitReader): void {
  const tag = r.bits(4);
  switch (tag) {
    case 0: // Var
      r.natural();
      return;
    case 1: // Delay
    case 2: // LamAbs
    case 5: // Force
      skipTerm(r);
      return;
    case 3: // Apply
      skipTerm(r);
      skipTerm(r);
      return;
    case 4: {
      // Constant: its type as a list of 4-bit tags, then its value
      const tags: number[] = [];
      r.list(() => tags.push(r.bits(4)));
      skipValue(r, typeOf(tags));
      return;
    }
    case 6: // Error
      return;
    case 7: // Builtin
      r.bits(7);
      return;
    case 8: // Constr
      r.natural();
      r.list(() => {
        skipTerm(r);
      });
      return;
    case 9: // Case
      skipTerm(r);
      r.list(() => {
        skipTerm(r);
      });
      return;
    default:
      throw new DataError(`flat: unknown term tag ${String(tag)}`);
  }
}

class BitWriter {
  private readonly out: number[] = [];
  private cur = 0;
  private n = 0;

  bit(b: number): void {
    this.cur = (this.cur << 1) | (b & 1);
    this.n += 1;
    if (this.n === 8) {
      this.out.push(this.cur);
      this.cur = 0;
      this.n = 0;
    }
  }

  bits(v: number, count: number): void {
    for (let k = count - 1; k >= 0; k--) this.bit((v >> k) & 1);
  }

  filler(): void {
    while (this.n !== 7) this.bit(0);
    this.bit(1);
  }

  byte(v: number): void {
    this.bits(v, 8);
  }

  bytes(): Uint8Array {
    if (this.n !== 0) throw new DataError("flat: the writer is not on a byte boundary");
    return Uint8Array.from(this.out);
  }
}

const fromHex = (hex: Hex): Uint8Array => {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) throw new DataError("not hex");
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
};
const toHex = (bytes: Uint8Array): Hex =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** CBOR major type 2 (byte string), definite length. */
export function cborBytes(bytes: Uint8Array): Uint8Array {
  const n = bytes.length;
  const head =
    n < 24
      ? [0x40 + n]
      : n < 0x100
        ? [0x58, n]
        : n < 0x10000
          ? [0x59, n >> 8, n & 0xff]
          : [0x5a, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  return Uint8Array.from([...head, ...bytes]);
}

/** The flat program inside a compiled script, under any number of CBOR byte-string wrappers. */
export function flatOf(code: Hex): Uint8Array {
  let bytes = fromHex(code);
  for (let depth = 0; depth < 3; depth++) {
    const h = bytes[0] ?? 0;
    if (h < 0x40 || h > 0x5a) return bytes;
    const extra = h < 0x58 ? 0 : 2 ** (h - 0x58);
    let len = h < 0x58 ? h - 0x40 : 0;
    for (let k = 1; k <= extra; k++) len = len * 256 + (bytes[k] ?? 0);
    const body = bytes.subarray(1 + extra);
    if (body.length !== len) return bytes;
    bytes = body;
  }
  return bytes;
}

/**
 * Applies `params` (each the CBOR hex of a Plutus data value) to the compiled script `code`,
 * in order. Returns the script double CBOR-wrapped, as MeshJS's `applyParamsToScript` does.
 */
export function applyDataParams(code: Hex, params: Hex[]): Hex {
  const flat = flatOf(code);
  const w = new BitWriter();
  const r = new BitReader(flat, w);
  r.natural();
  r.natural();
  r.natural();
  params.forEach(() => {
    w.bits(3, 4); // Apply, once per parameter
  });
  skipTerm(r);
  r.filler(false);
  if (r.pos !== flat.length * 8) throw new DataError("flat: bytes after the program");
  for (const param of params) {
    const data = fromHex(param);
    w.bits(4, 4); // Constant
    w.bit(1); // type list: one tag,
    w.bits(8, 4); // data,
    w.bit(0); // end of list
    w.filler();
    for (let at = 0; at < data.length; at += 255) {
      const chunk = data.subarray(at, at + 255);
      w.byte(chunk.length);
      for (const b of chunk) w.byte(b);
    }
    w.byte(0);
  }
  w.filler();
  return toHex(cborBytes(cborBytes(w.bytes())));
}
