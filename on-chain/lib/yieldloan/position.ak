//// Position NFT naming. See `spec/yieldloan.md`, Assets.

use aiken/cbor
use aiken/crypto
use cardano/assets.{AssetName}
use cardano/transaction.{OutputReference}

/// Asset name of the position NFT minted with `seed`.
///
/// It is `blake2b_256` of the CBOR-serialised output reference, which is the
/// same value as the datum hash of that output reference. The minting
/// transaction must spend `seed`, and a UTxO can be spent only once, so no two
/// positions can share a name.
pub fn position_name(seed: OutputReference) -> AssetName {
  seed
    |> cbor.serialise
    |> crypto.blake2b_256
}

// Test vectors shared with the off-chain code. The expected values were
// computed outside Aiken from the bytes shown, so a TypeScript implementation
// can be checked against the same numbers.
//
// seed.transaction_id = 000102...1f (32 bytes)
// serialised          = d8799f 5820 <transaction_id> <index> ff

const vector_tx_id =
  #"000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"

test position_name_vector_index_0() {
  let seed = OutputReference { transaction_id: vector_tx_id, output_index: 0 }
  position_name(seed) == #"43ad75d45f7db29680da9255037d1efc023caed83a69a1d6f7b3a330b9383f9e"
}

test position_name_vector_index_1() {
  let seed = OutputReference { transaction_id: vector_tx_id, output_index: 1 }
  position_name(seed) == #"9bed81064eb4c2cc5f970689e92b53bfc6ea7072a98b04095dd1792e7befa5d6"
}

// Index 24 is the first one that takes two CBOR bytes (0x18 0x18).
test position_name_vector_index_24() {
  let seed = OutputReference { transaction_id: vector_tx_id, output_index: 24 }
  position_name(seed) == #"fc9ea1787d6e27c1479c1e065670c92a89b7d48cdbd5f3e64c0908ce077bcbdd"
}

test position_name_differs_per_seed() {
  let a = OutputReference { transaction_id: vector_tx_id, output_index: 0 }
  let b = OutputReference { transaction_id: vector_tx_id, output_index: 1 }
  position_name(a) != position_name(b)
}
