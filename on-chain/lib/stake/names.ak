//// Token names of a position, as the stake script reads them
//// (`docs/v1/INTERFACES.md` section 1.3). The loan validator mints these;
//// the stake script only looks for them, so both must agree byte for byte.
//// The vectors below were computed outside Aiken (Python `hashlib.blake2b`,
//// `digest_size=28`) so the SDK and the loan validator can check the same
//// numbers.

use aiken/cbor
use aiken/crypto
use aiken/primitive/bytearray
use cardano/assets.{AssetName}
use yieldloan/types.{PositionId, borrower_prefix, lender_prefix, state_prefix}

/// `#"00" ++ position_id`: the state token, always at the loan script while
/// the position exists.
pub fn state_name(position_id: PositionId) -> AssetName {
  bytearray.concat(state_prefix, position_id)
}

/// `#"01" ++ position_id`: the lender token. Its holder is the lender side.
pub fn lender_name(position_id: PositionId) -> AssetName {
  bytearray.concat(lender_prefix, position_id)
}

/// `#"02" ++ blake2b_224(position_id ++ cbor(cycle))`: the borrower token of
/// loan number `cycle` of the position. A new name per cycle, so a borrower
/// token of an earlier loan never acts on a later one.
pub fn borrower_name(position_id: PositionId, cycle: Int) -> AssetName {
  bytearray.concat(
    borrower_prefix,
    crypto.blake2b_224(bytearray.concat(position_id, cbor.serialise(cycle))),
  )
}

// position_id = 000102...1b (28 bytes)
const vector_id = #"000102030405060708090a0b0c0d0e0f101112131415161718191a1b"

test sm_g06_state_and_lender_names_are_the_prefix_and_the_id() {
  and {
    state_name(vector_id) == #"00000102030405060708090a0b0c0d0e0f101112131415161718191a1b",
    lender_name(vector_id) == #"01000102030405060708090a0b0c0d0e0f101112131415161718191a1b",
  }
}

test sm_g06_borrower_name_vector_cycle_0() {
  borrower_name(vector_id, 0) == #"025def4533dcb59a7f1c862b6153a2c12f65c869e3b14683af02988d5f"
}

test sm_g06_borrower_name_vector_cycle_1() {
  borrower_name(vector_id, 1) == #"025023295d678bcdbd6475c89117f3652769c0a594aa4e668c1ef7b976"
}

// 23 is the last cycle that fits in one CBOR byte, 24 the first that takes
// two (0x18 0x18).
test sm_g06_borrower_name_vector_cycle_23_and_24() {
  and {
    borrower_name(vector_id, 23) == #"023b354c2eae5c1a061083db8b5057e4ed078e3855e6b527f9f537ab60",
    borrower_name(vector_id, 24) == #"0258004350add2a90c2e2ee144a98957641a207fc02ec18529f5de3dfe",
  }
}

test sm_g06_borrower_name_vector_cycle_1000() {
  borrower_name(vector_id, 1000) == #"025515175f219fed18a768058ab2e55a7da2974874c7ad26a3e7a75625"
}

test sm_g06_borrower_names_differ_per_cycle() {
  borrower_name(vector_id, 0) != borrower_name(vector_id, 1)
}

test sm_g06_names_are_29_bytes() {
  and {
    bytearray.length(state_name(vector_id)) == 29,
    bytearray.length(lender_name(vector_id)) == 29,
    bytearray.length(borrower_name(vector_id, 7)) == 29,
  }
}
