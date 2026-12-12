//// The price record (`spec/v1.md` 4.3): a ContractsLibrary Settings
//// instance whose `current` value is a `PriceRecord`. `validators/price.ak`
//// forwards here, so the tests in `price/tests/price.ak` run the exact code
//// the validator runs.

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/settings/reference.{reference_mint, reference_spend}
use contracts_library/settings/types.{
  MintRedeemer, SettingsDatum, SpendRedeemer,
} as library
use yieldloan/types.{PriceRecord}

/// SM-PR01: the admissible value of the price record. `num > 0` and
/// `den > 0` make `num / den` a positive price; `as_of >= 0` is a POSIX time.
/// A value of another shape fails the transaction.
pub fn is_price_record(data: Data) -> Bool {
  expect record: PriceRecord = data
  and {
    record.num > 0,
    record.den > 0,
    record.as_of >= 0,
  }
}

/// The mint handler: launch (once, from `seed`) and burn, as the library's
/// Settings contract, with `is_price_record` as the value check.
pub fn mint(
  seed: OutputReference,
  admin: Credential,
  token_name: AssetName,
  redeemer: MintRedeemer,
  policy_id: PolicyId,
  self: Transaction,
) -> Bool {
  reference_mint(
    seed,
    admin,
    token_name,
    redeemer,
    policy_id,
    self,
    is_price_record,
  )
}

/// The spend handler: SM-PR02. `admin` both proposes and applies; apply
/// waits until `next_apply` (at least `apply_delay_ms` after the propose).
pub fn spend(
  admin: Credential,
  apply_delay_ms: Int,
  datum: Option<SettingsDatum>,
  redeemer: SpendRedeemer,
  own_ref: OutputReference,
  self: Transaction,
) -> Bool {
  reference_spend(
    admin,
    admin,
    apply_delay_ms,
    datum,
    redeemer,
    own_ref,
    self,
    is_price_record,
  )
}
