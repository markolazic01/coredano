//// Identifiers: the position id, the three token names and the position's
//// stake script hash. See `spec/v1.md` section 2 and
//// `docs/v1/INTERFACES.md` sections 1.3 and 1.4.
////
//// The SDK reproduces every function here byte for byte; the vectors in
//// `lib/yieldloan/tests/general.ak` (SM-G06) are shared with its codec tests.

use aiken/cbor
use aiken/crypto.{ScriptHash}
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}
use yieldloan/types.{
  PositionId, StakeTemplate, borrower_prefix, lender_prefix, state_prefix,
}

/// `blake2b_224(cbor.serialise(seed))`: 28 bytes. Create must spend `seed`,
/// and an output can be spent once, so no two positions share an id.
pub fn position_id(seed: OutputReference) -> PositionId {
  seed
    |> cbor.serialise
    |> crypto.blake2b_224
}

/// `#"00" ++ id`: the state token, always at the loan script.
pub fn state_name(id: PositionId) -> AssetName {
  bytearray.concat(state_prefix, id)
}

/// `#"01" ++ id`: the lender token. Its holder is the lender side.
pub fn lender_name(id: PositionId) -> AssetName {
  bytearray.concat(lender_prefix, id)
}

/// `#"02" ++ blake2b_224(id ++ cbor.serialise(cycle))`: the borrower token of
/// loan number `cycle`. A new name per cycle, so a borrower token of an
/// earlier loan can never act on a later one (NP-05).
pub fn borrower_name(id: PositionId, cycle: Int) -> AssetName {
  bytearray.concat(
    borrower_prefix,
    crypto.blake2b_224(bytearray.concat(id, cbor.serialise(cycle))),
  )
}

/// The position's stake script hash, computed from the deployment's template:
/// `blake2b_224(prefix ++ loan_policy ++ middle ++ id ++ suffix)`. The template
/// is the applied stake script with its two per-position parameters cut out,
/// so this equals the hash of `stake(settings_policy, settings_token_name,
/// loan_policy, id)` without trusting anything the transaction says.
pub fn stake_hash(
  template: StakeTemplate,
  loan_policy: PolicyId,
  id: PositionId,
) -> ScriptHash {
  template.suffix
    |> bytearray.concat(id, _)
    |> bytearray.concat(template.middle, _)
    |> bytearray.concat(loan_policy, _)
    |> bytearray.concat(template.prefix, _)
    |> crypto.blake2b_224
}

/// Where every Offer sits: the loan script with no stake credential.
pub fn offer_address(loan_policy: PolicyId) -> Address {
  address.from_script(loan_policy)
}

/// Where Active and Ended sit: the loan script, staked to the position's
/// stake script, so the collateral's rewards accrue to the position.
pub fn loan_address(loan_policy: PolicyId, stake: ScriptHash) -> Address {
  Address {
    payment_credential: Script(loan_policy),
    stake_credential: Some(Inline(Script(stake))),
  }
}
