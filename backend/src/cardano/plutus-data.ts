// A small reader of Plutus Data CBOR (inline datums), enough for the shapes the backend reads
// itself: the price record (INTERFACES.md 1.2, a ContractsLibrary SettingsDatum whose `current`
// is a PriceRecord) and the treasury tag (`B stake_hash`). Position and Settings datums are
// decoded by the SDK.

export type PlutusData =
  | { constr: number; fields: PlutusData[] }
  | { int: bigint }
  | { bytes: string }
  | { list: PlutusData[] }
  | { map: { k: PlutusData; v: PlutusData }[] };

export class DataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataError";
  }
}

const MAX_DEPTH = 64;

class Reader {
  private pos = 0;
  constructor(private readonly buf: Uint8Array) {}

  done(): boolean {
    return this.pos >= this.buf.length;
  }

  byte(): number {
    const b = this.buf[this.pos];
    if (b === undefined) throw new DataError("unexpected end of CBOR");
    this.pos++;
    return b;
  }

  peek(): number {
    const b = this.buf[this.pos];
    if (b === undefined) throw new DataError("unexpected end of CBOR");
    return b;
  }

  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new DataError("unexpected end of CBOR");
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  /** The argument of a head byte; null for the indefinite marker (31). */
  arg(info: number): bigint | null {
    if (info < 24) return BigInt(info);
    if (info === 24) return BigInt(this.byte());
    if (info >= 25 && info <= 27) {
      const size = 2 ** (info - 24);
      let v = 0n;
      for (const b of this.bytes(size)) v = (v << 8n) | BigInt(b);
      return v;
    }
    if (info === 31) return null;
    throw new DataError(`unsupported CBOR argument ${String(info)}`);
  }
}

const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

function smallLength(n: bigint): number {
  if (n > 1_000_000n) throw new DataError("CBOR length too large");
  return Number(n);
}

function readBytes(r: Reader, info: number): Uint8Array {
  const len = r.arg(info);
  if (len !== null) return r.bytes(smallLength(len));
  // Indefinite bytes: definite chunks until the break byte.
  const chunks: Uint8Array[] = [];
  while (r.peek() !== 0xff) {
    const head = r.byte();
    if (head >> 5 !== 2) throw new DataError("bad chunk in indefinite bytes");
    chunks.push(readBytes(r, head & 0x1f));
  }
  r.byte();
  return Buffer.concat(chunks);
}

function readItems(r: Reader, info: number, depth: number): PlutusData[] {
  const len = r.arg(info);
  const items: PlutusData[] = [];
  if (len === null) {
    while (r.peek() !== 0xff) items.push(readData(r, depth + 1));
    r.byte();
    return items;
  }
  for (let i = 0; i < smallLength(len); i++) items.push(readData(r, depth + 1));
  return items;
}

function readData(r: Reader, depth: number): PlutusData {
  if (depth > MAX_DEPTH) throw new DataError("Plutus Data nested too deep");
  const head = r.byte();
  const major = head >> 5;
  const info = head & 0x1f;
  switch (major) {
    case 0: {
      const v = r.arg(info);
      if (v === null) throw new DataError("indefinite integer");
      return { int: v };
    }
    case 1: {
      const v = r.arg(info);
      if (v === null) throw new DataError("indefinite integer");
      return { int: -1n - v };
    }
    case 2:
      return { bytes: toHex(readBytes(r, info)) };
    case 4:
      return { list: readItems(r, info, depth) };
    case 5: {
      const len = r.arg(info);
      const map: { k: PlutusData; v: PlutusData }[] = [];
      const entry = () => ({ k: readData(r, depth + 1), v: readData(r, depth + 1) });
      if (len === null) {
        while (r.peek() !== 0xff) map.push(entry());
        r.byte();
      } else {
        for (let i = 0; i < smallLength(len); i++) map.push(entry());
      }
      return { map };
    }
    case 6: {
      const tag = r.arg(info);
      if (tag === null) throw new DataError("indefinite tag");
      if (tag >= 121n && tag <= 127n) return constr(Number(tag - 121n), r, depth);
      if (tag >= 1280n && tag <= 1400n) return constr(Number(tag - 1280n) + 7, r, depth);
      if (tag === 102n) {
        const inner = readData(r, depth + 1);
        if (!("list" in inner) || inner.list.length !== 2) throw new DataError("bad tag 102");
        const [index, fields] = inner.list;
        if (
          index === undefined ||
          !("int" in index) ||
          fields === undefined ||
          !("list" in fields)
        ) {
          throw new DataError("bad tag 102");
        }
        return { constr: Number(index.int), fields: fields.list };
      }
      if (tag === 2n || tag === 3n) {
        const b = r.byte();
        if (b >> 5 !== 2) throw new DataError("bad bignum");
        const n = BigInt(`0x${toHex(readBytes(r, b & 0x1f)) || "0"}`);
        return { int: tag === 2n ? n : -1n - n };
      }
      throw new DataError(`unsupported CBOR tag ${tag.toString()}`);
    }
    default:
      throw new DataError(`not Plutus Data (major type ${String(major)})`);
  }
}

function constr(index: number, r: Reader, depth: number): PlutusData {
  const head = r.byte();
  if (head >> 5 !== 4) throw new DataError("constructor fields must be a list");
  return { constr: index, fields: readItems(r, head & 0x1f, depth) };
}

/** Decodes one Plutus Data value from hex CBOR. Throws DataError on anything else. */
export function decodePlutusData(hex: string): PlutusData {
  if (!/^([0-9a-fA-F]{2})+$/.test(hex)) throw new DataError("not hex");
  const r = new Reader(Buffer.from(hex, "hex"));
  const data = readData(r, 0);
  if (!r.done()) throw new DataError("trailing bytes after Plutus Data");
  return data;
}

// --- accessors that throw DataError on a shape mismatch ---

export function asConstr(d: PlutusData | undefined, index: number, arity: number): PlutusData[] {
  if (d === undefined || !("constr" in d) || d.constr !== index) {
    throw new DataError(`expected constructor ${String(index)}`);
  }
  if (d.fields.length !== arity) throw new DataError(`expected ${String(arity)} fields`);
  return d.fields;
}

export function asInt(d: PlutusData | undefined): bigint {
  if (d === undefined || !("int" in d)) throw new DataError("expected an integer");
  return d.int;
}

export function asBytes(d: PlutusData | undefined): string {
  if (d === undefined || !("bytes" in d)) throw new DataError("expected bytes");
  return d.bytes;
}

/** Aiken `Option`: `Some` = constructor 0 [x], `None` = constructor 1 []. */
export function asOption(d: PlutusData | undefined): PlutusData | null {
  if (d !== undefined && "constr" in d) {
    if (d.constr === 1 && d.fields.length === 0) return null;
    if (d.constr === 0 && d.fields.length === 1) return d.fields[0] ?? null;
  }
  throw new DataError("expected an Option");
}
