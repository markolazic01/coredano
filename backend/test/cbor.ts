// A tiny Plutus Data CBOR writer for test vectors (the shapes the chain serves: constructor
// fields as indefinite lists, as the Plutus serialiser writes them).
const head = (major: number, n: bigint): string => {
  const m = major << 5;
  if (n < 24n) return (m | Number(n)).toString(16).padStart(2, "0");
  const sizes: [number, number][] = [
    [24, 1],
    [25, 2],
    [26, 4],
    [27, 8],
  ];
  for (const [info, bytes] of sizes) {
    if (n < 2n ** BigInt(8 * bytes)) {
      return (m | info).toString(16).padStart(2, "0") + n.toString(16).padStart(2 * bytes, "0");
    }
  }
  throw new RangeError("too large for a head");
};

export const int = (n: bigint | number): string => {
  const v = BigInt(n);
  if (v >= 2n ** 64n) {
    const hex = v.toString(16);
    const even = hex.length % 2 ? `0${hex}` : hex;
    return `c2${bytes(even)}`;
  }
  return v >= 0n ? head(0, v) : head(1, -1n - v);
};
export const bytes = (hex: string): string => head(2, BigInt(hex.length / 2)) + hex;
export const list = (...items: string[]): string => `9f${items.join("")}ff`;
export const defList = (...items: string[]): string =>
  head(4, BigInt(items.length)) + items.join("");
export const constr = (index: number, ...fields: string[]): string => {
  const tag = index < 7 ? head(6, BigInt(121 + index)) : head(6, BigInt(1280 + index - 7));
  return tag + (fields.length === 0 ? "80" : list(...fields));
};
export const some = (x: string) => constr(0, x);
export const none = () => constr(1);
export const priceRecord = (num: bigint | number, den: bigint | number, asOf: number) =>
  constr(0, int(num), int(den), int(asOf));
export const priceDatum = (current: string, next: string | null, nextApply: number | null) =>
  constr(
    0,
    current,
    next === null ? none() : some(next),
    nextApply === null ? none() : some(int(nextApply)),
  );
