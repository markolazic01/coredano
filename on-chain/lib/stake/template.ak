//// The hash of a position's stake script, computed from the template the SDK
//// cuts out of the blueprint at deploy time (`docs/v1/INTERFACES.md`
//// section 1.4). The loan validator calls `stake_hash` to check that Create
//// registers, Take stakes to, Repay resets the vote of, and Close
//// deregisters *this* position's stake script.

use aiken/crypto.{ScriptHash}
use aiken/primitive/bytearray
use cardano/assets.{PolicyId}
use yieldloan/types.{PositionId, StakeTemplate}

/// `blake2b_224(prefix ++ loan_policy ++ middle ++ position_id ++ suffix)`.
///
/// `prefix` starts with the Plutus V3 tag `#"03"` and holds the applied
/// Settings NFT parameters; `loan_policy` and `position_id` are the last two
/// parameters of `validators/stake.ak`, in that order.
pub fn stake_hash(
  template: StakeTemplate,
  loan_policy: PolicyId,
  position_id: PositionId,
) -> ScriptHash {
  template.prefix
    |> bytearray.concat(loan_policy)
    |> bytearray.concat(template.middle)
    |> bytearray.concat(position_id)
    |> bytearray.concat(template.suffix)
    |> crypto.blake2b_224
}

// Vector computed outside Aiken: blake2b_224(03aabb ++ a0 x 28 ++ cc ++
// 000102..1b ++ ddee).
test stake_hash_concatenates_in_parameter_order() {
  stake_hash(
    StakeTemplate { prefix: #"03aabb", middle: #"cc", suffix: #"ddee" },
    #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0",
    #"000102030405060708090a0b0c0d0e0f101112131415161718191a1b",
  ) == #"8056e528b8e55c93e70b02f719b067feebccbf47d2bc6211321b52ff"
}

test stake_hash_differs_per_position() {
  let template = StakeTemplate { prefix: #"03aabb", middle: #"cc", suffix: #"" }
  let policy = #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0"
  stake_hash(
    template,
    policy,
    #"000102030405060708090a0b0c0d0e0f101112131415161718191a1b",
  ) != stake_hash(
    template,
    policy,
    #"000102030405060708090a0b0c0d0e0f101112131415161718191a1c",
  )
}
