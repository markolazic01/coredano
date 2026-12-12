//// Payouts to the lender and the borrower. See `spec/yieldloan.md`, Payout
//// tag.

use aiken/collection/list
use cardano/address.{Address}
use cardano/assets.{AssetName}
use cardano/transaction.{Datum, InlineDatum, Output}
use yieldloan/types.{Asset}

/// The inline datum of every lender payout: the bare position name. It ties
/// the payout to one position, so one output cannot settle two obligations.
pub fn tag(name: AssetName) -> Datum {
  InlineDatum(name)
}

/// Some output pays `address` at least `principal` units of `asset` and at
/// least `lovelace`, tagged with the position `name`.
pub fn pays_lender(
  outputs: List<Output>,
  address: Address,
  name: AssetName,
  asset: Asset,
  principal: Int,
  lovelace: Int,
) -> Bool {
  list.any(
    outputs,
    fn(o) {
      and {
        o.address == address,
        o.datum == tag(name),
        assets.quantity_of(o.value, asset.policy_id, asset.asset_name) >= principal,
        assets.lovelace_of(o.value) >= lovelace,
      }
    },
  )
}

/// Some output pays `address` at least `lovelace` and is not tagged with the
/// position `name`, so it is never the lender's payout even when both parties
/// share an address.
pub fn pays_borrower(
  outputs: List<Output>,
  address: Address,
  name: AssetName,
  lovelace: Int,
) -> Bool {
  list.any(
    outputs,
    fn(o) {
      and {
        o.address == address,
        o.datum != tag(name),
        assets.lovelace_of(o.value) >= lovelace,
      }
    },
  )
}
