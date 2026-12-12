//// The position UTxO a spend handler validates, and the checks every action
//// shares: one position per transaction, the exact mint, token presence, the
//// continuing output. See `spec/v1.md` 4.1 and `docs/v1/INTERFACES.md` 1.5.

use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference}
use yieldloan/guard.{require}
use yieldloan/ids
use yieldloan/types.{Asset, PositionDatum, PositionId, state_prefix}

/// The position being spent.
pub type Position {
  /// The loan script hash, which is also the tokens' policy id.
  policy: PolicyId,
  /// The position id, read from the state token's name.
  id: PositionId,
  /// The spent UTxO.
  output: Output,
}

/// The position at `own_ref`. Fails unless the input sits at a script, holds
/// exactly one token of that script's policy and that token is a state token
/// (SM-G02: value sent to the script without one is unspendable), carries an
/// inline datum (SM-G04), and is the only input at the loan payment credential
/// (SM-G01).
pub fn spent(own_ref: OutputReference, inputs: List<Input>) -> Position {
  let input = when transaction.find_input(inputs, own_ref) is {
    Some(input) -> input
    None -> fail @"position: own input not found"
  }
  expect Script(policy) = input.output.address.payment_credential
  let id = when dict.to_pairs(assets.tokens(input.output.value, policy)) is {
    [Pair(name, 1)] ->
      if bytearray.length(name) == 29 && bytearray.take(name, 1) == state_prefix {
        bytearray.drop(name, 1)
      } else {
        fail @"position: the token is not a state token"
      }
    _ -> fail @"position: the input does not hold exactly one state token"
  }
  expect and {
      require(
        when input.output.datum is {
          InlineDatum(_) -> True
          _ -> False
        },
        @"position: the datum is inline",
      ),
      require(
        list.count(
          inputs,
          fn(i) { i.output.address.payment_credential == Script(policy) },
        ) == 1,
        @"position: a transaction spends one position",
      ),
    }
  Position { policy, id, output: input.output }
}

/// `ByPosition` mints and burns pass only when the transaction spends a
/// position UTxO (SM-G03); that position's spend handler checks the exact
/// mint.
pub fn is_spent(inputs: List<Input>, policy: PolicyId) -> Bool {
  list.any(
    inputs,
    fn(i) {
      i.output.address.payment_credential == Script(policy) && list.any(
        dict.keys(assets.tokens(i.output.value, policy)),
        fn(name) { bytearray.take(name, 1) == state_prefix },
      )
    },
  )
}

/// The tokens minted (positive) and burned (negative) under the policy are
/// exactly `expected`.
pub fn mints_exactly(
  mint: Assets,
  policy: PolicyId,
  expected: List<Pair<AssetName, Int>>,
) -> Bool {
  dict.to_pairs(assets.tokens(mint, policy)) == expected
}

/// Nothing is minted or burned under the policy.
pub fn mints_nothing(mint: Assets, policy: PolicyId) -> Bool {
  dict.is_empty(assets.tokens(mint, policy))
}

/// A spent input holds the token `name` of the policy (spec 2, Holder check;
/// a token minted in the same transaction is checked by the mint rules
/// instead).
pub fn holds(inputs: List<Input>, policy: PolicyId, name: AssetName) -> Bool {
  list.any(
    inputs,
    fn(i) { assets.quantity_of(i.output.value, policy, name) >= 1 },
  )
}

/// The lender side is present: a spent input holds the lender token.
pub fn lender_present(inputs: List<Input>, p: Position) -> Bool {
  holds(inputs, p.policy, ids.lender_name(p.id))
}

/// The only output at the loan payment credential, whatever its stake part.
/// Every continuing action has exactly one, so no value can be left at the
/// script beside the position (NP-11).
pub fn single_output(outputs: List<Output>, policy: PolicyId) -> Output {
  when
    list.filter(
      outputs,
      fn(o) { o.address.payment_credential == Script(policy) },
    )
  is {
    [o] -> o
    _ -> fail @"position: exactly one output at the loan script"
  }
}

/// No output at the loan payment credential (Close).
pub fn no_output(outputs: List<Output>, policy: PolicyId) -> Bool {
  !list.any(outputs, fn(o) { o.address.payment_credential == Script(policy) })
}

/// The state token of position `id`, plus `amount` of `asset` (none when 0).
pub fn tokens(
  policy: PolicyId,
  id: PositionId,
  asset: Asset,
  amount: Int,
) -> Assets {
  assets.from_asset(policy, ids.state_name(id), 1)
    |> assets.add(asset.policy_id, asset.asset_name, amount)
}

/// A position output: at `address`, with `datum` inline, exactly `tokens` and
/// `lovelace`, and no reference script (NP-11, NP-12).
pub fn is_output(
  o: Output,
  address: Address,
  datum: PositionDatum,
  tokens: Assets,
  lovelace: Int,
) -> Bool {
  and {
    require(o.address == address, @"output: address"),
    require(o.datum == InlineDatum(datum), @"output: datum"),
    require(
      assets.without_lovelace(o.value) == tokens,
      @"output: tokens are exactly the state token and the principal",
    ),
    require(assets.lovelace_of(o.value) == lovelace, @"output: lovelace"),
    require(o.reference_script == None, @"output: no reference script"),
  }
}

/// The datum's terms.
pub fn terms_of(datum: PositionDatum) -> types.LoanTerms {
  when datum is {
    types.Offer { terms, .. } -> terms
    types.Active { terms, .. } -> terms
    types.Ended { terms, .. } -> terms
  }
}
