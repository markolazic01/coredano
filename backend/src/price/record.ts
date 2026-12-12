// The protocol price record (spec 4.3, INTERFACES.md 1.2): a ContractsLibrary SettingsDatum
// `Constr 0 [current, next: Option<Data>, next_apply: Option<Int>]` whose `current` (and
// pending `next`) is `PriceRecord = Constr 0 [num, den, as_of]`.
import {
  DataError,
  asConstr,
  asInt,
  asOption,
  decodePlutusData,
  type PlutusData,
} from "../cardano/plutus-data.js";
import type { ChainUtxo } from "../chain/types.js";
import type { PriceRecord } from "../domain.js";

export interface PriceState {
  current: PriceRecord;
  next: PriceRecord | null;
  nextApply: number | null;
}

/** SM-PR01: only `num > 0`, `den > 0`, `as_of >= 0` is a price record. */
export function priceRecordOf(d: PlutusData | undefined): PriceRecord {
  const [num, den, asOf] = asConstr(d, 0, 3).map(asInt) as [bigint, bigint, bigint];
  if (num <= 0n || den <= 0n || asOf < 0n) throw new DataError("not an admissible price record");
  if (asOf > BigInt(Number.MAX_SAFE_INTEGER)) throw new DataError("as_of out of range");
  return { num, den, asOf: Number(asOf) };
}

export function decodePriceDatum(cborHex: string): PriceState {
  const [current, next, nextApply] = asConstr(decodePlutusData(cborHex), 0, 3);
  const pending = asOption(next);
  const apply = asOption(nextApply);
  return {
    current: priceRecordOf(current),
    next: pending === null ? null : priceRecordOf(pending),
    nextApply: apply === null ? null : Number(asInt(apply)),
  };
}

/**
 * The price record from the UTxOs at the price address: the one holding exactly one price NFT
 * with an inline datum that decodes. Null when none (not deployed yet) or more than one
 * qualifies (never trust an ambiguous record).
 */
export function findPrice(
  utxos: ChainUtxo[],
  nftUnit: string,
): { state: PriceState; utxo: ChainUtxo } | null {
  const found = utxos.flatMap((utxo) => {
    const nft = utxo.output.amount.find((a) => a.unit === nftUnit);
    if (nft?.quantity !== "1" || utxo.output.plutusData === undefined) return [];
    try {
      return [{ state: decodePriceDatum(utxo.output.plutusData), utxo }];
    } catch {
      return [];
    }
  });
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The price as a number of whole principal units per ADA (for display only). */
export function adaPrice(p: Pick<PriceRecord, "num" | "den">, decimals: number): number {
  return Number(p.num) / Number(p.den) / 10 ** decimals;
}
