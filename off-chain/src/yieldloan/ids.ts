// Position ids and token names: INTERFACES.md section 1.3, byte for byte as the
// validators compute them (`blake2b_224`, `cbor.serialise`).
import { cst } from "@meshsdk/core";

import { encodeOutputReference } from "./codec.js";
import { cborOf, i } from "./data.js";
import { DataError } from "./errors.js";
import type { Hex, UtxoRef } from "./types.js";

export const STATE_PREFIX = "00";
export const LENDER_PREFIX = "01";
export const BORROWER_PREFIX = "02";

const HASH28 = /^[0-9a-f]{56}$/;

/** Blake2b-224 of bytes given in hex. */
export function blake2b224(hex: Hex): Hex {
  return (cst.blake2b.hash as (message: string, length: number) => string)(hex, 28);
}

function checkId(id: Hex): Hex {
  if (!HASH28.test(id)) throw new DataError("a position id is 28 bytes of hex");
  return id;
}

/** `blake2b_224(cbor.serialise(seed))`: the id of the position Create makes from `seed`. */
export function positionIdOf(seed: UtxoRef): Hex {
  return blake2b224(cborOf(encodeOutputReference(seed)));
}

export const stateTokenName = (id: Hex): Hex => STATE_PREFIX + checkId(id);
export const lenderTokenName = (id: Hex): Hex => LENDER_PREFIX + checkId(id);

/** `#"02" ++ blake2b_224(position_id ++ cbor.serialise(cycle))`: a new name per loan. */
export function borrowerTokenName(id: Hex, cycle: number): Hex {
  if (!Number.isSafeInteger(cycle) || cycle < 0) throw new DataError("a cycle is a whole number");
  return BORROWER_PREFIX + blake2b224(checkId(id) + cborOf(i(cycle)));
}

/** The position id inside a state or lender token name; null for anything else. */
export function positionIdOfName(name: Hex): Hex | null {
  if (name.length !== 58) return null;
  const prefix = name.slice(0, 2);
  return prefix === STATE_PREFIX || prefix === LENDER_PREFIX ? name.slice(2) : null;
}
