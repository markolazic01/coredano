//// Tagged payouts: repayment to `proceeds_to` (SM-R05), claimed collateral to
//// `proceeds_to` (SM-D03) and the open fee to the treasury (SM-T08). See
//// `spec/v1.md` section 2, Tagged output.
////
//// The inline datum of a payout is the bare position id. A transaction spends
//// at most one position (SM-G01), and an output carries one datum, so one
//// output can never be counted for two positions (NP-13).

use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash}
use cardano/address.{Address, Credential, Script}
use cardano/assets.{Assets, Lovelace}
use cardano/transaction.{Datum, InlineDatum, Output}
use yieldloan/types.{Asset, PositionId}

/// The transaction withdraws no rewards from the position's stake script.
///
/// A reward payout to `rewards_to` is tagged with the position id as well
/// (SM-S07), so beside an action that checks its own tagged payout one output
/// could count for both, and the rewards be skimmed (NP-13). Actions with a
/// tagged payout therefore run without a withdrawal of the same position;
/// withdraw first, or after.
pub fn no_withdrawal(
  withdrawals: Pairs<Credential, Lovelace>,
  stake: ScriptHash,
) -> Bool {
  !pairs.has_key(withdrawals, Script(stake))
}

/// The inline datum of every payout of position `id`.
pub fn tag(id: PositionId) -> Datum {
  InlineDatum(id)
}

/// The value holds ADA and `asset` and nothing else. Anyone may trigger some
/// payouts, so a payout must not be a way to push foreign tokens onto its
/// receiver.
fn holds_only(value: Assets, asset: Asset) -> Bool {
  list.all(
    assets.flatten(value),
    fn(entry) {
      let (policy_id, asset_name, _) = entry
      policy_id == assets.ada_policy_id || policy_id == asset.policy_id && asset_name == asset.asset_name
    },
  )
}

/// Some output pays `to` at least `amount` of `asset`, holds only `asset` and
/// ADA, and is tagged with `id`.
pub fn pays_asset(
  outputs: List<Output>,
  to: Address,
  id: PositionId,
  asset: Asset,
  amount: Int,
) -> Bool {
  list.any(
    outputs,
    fn(o) {
      and {
        o.address == to,
        o.datum == tag(id),
        assets.quantity_of(o.value, asset.policy_id, asset.asset_name) >= amount,
        holds_only(o.value, asset),
      }
    },
  )
}

/// Some output pays `to` at least `lovelace`, holds only ADA, and is tagged
/// with `id`.
pub fn pays_lovelace(
  outputs: List<Output>,
  to: Address,
  id: PositionId,
  lovelace: Int,
) -> Bool {
  list.any(
    outputs,
    fn(o) {
      and {
        o.address == to,
        o.datum == tag(id),
        assets.lovelace_of(o.value) >= lovelace,
        assets.without_lovelace(o.value) == assets.zero,
      }
    },
  )
}
