//// The position NFT and the position UTxO that holds it. See
//// `spec/yieldloan.md`, Assets.

use aiken/cbor
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto
use cardano/address.{Script}
use cardano/assets.{AssetName, Assets, Lovelace, PolicyId}
use cardano/transaction.{Input, Output, OutputReference}

/// The position UTxO a spend handler is validating.
pub type Position {
  /// The YieldLoan script hash, which is also the NFT's policy id.
  policy: PolicyId,
  /// The position NFT's asset name.
  name: AssetName,
  /// Lovelace in the position UTxO.
  lovelace: Lovelace,
}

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

/// The position at `own_ref`. Fails unless it sits at a script and holds
/// exactly one token of that script's policy, which is what makes it
/// authentic: the mint handler only ever puts a fresh NFT at the script.
pub fn spent(own_ref: OutputReference, inputs: List<Input>) -> Position {
  expect Some(input) = transaction.find_input(inputs, own_ref)
  expect Script(policy) = input.output.address.payment_credential
  when dict.to_pairs(assets.tokens(input.output.value, policy)) is {
    [Pair(name, 1)] ->
      Position {
        policy,
        name,
        lovelace: assets.lovelace_of(input.output.value),
      }
    _ -> fail @"position: the input does not hold exactly one position NFT"
  }
}

/// Outputs whose payment credential is the YieldLoan script, whatever their
/// stake credential.
pub fn outputs_at_script(
  outputs: List<Output>,
  policy: PolicyId,
) -> List<Output> {
  list.filter(outputs, fn(o) { o.address.payment_credential == Script(policy) })
}

/// Spec Invariant 8: a transaction spends at most one position, so one
/// payout can never be counted for two positions.
pub fn is_only_script_input(inputs: List<Input>, policy: PolicyId) -> Bool {
  list.count(
    inputs,
    fn(i) { i.output.address.payment_credential == Script(policy) },
  ) == 1
}

/// The transaction burns this position's NFT and mints or burns nothing else
/// under the policy.
pub fn burns_only(mint: Assets, position: Position) -> Bool {
  dict.to_pairs(assets.tokens(mint, position.policy)) == [
    Pair(position.name, -1),
  ]
}

/// The transaction mints or burns nothing under the policy.
pub fn mints_nothing(mint: Assets, policy: PolicyId) -> Bool {
  dict.is_empty(assets.tokens(mint, policy))
}

/// `BurnPosition`: something is burned under the policy and nothing minted.
/// The spend rules decide when a position may close.
pub fn only_burns(mint: Assets, policy: PolicyId) -> Bool {
  let tokens = dict.to_pairs(assets.tokens(mint, policy))
  tokens != [] && list.all(tokens, fn(token) { token.2nd < 0 })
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
