//// YieldLoan v1 price record: a second ContractsLibrary Settings instance
//// whose `current` value is a `PriceRecord` (1 ADA = `num / den` smallest
//// units of the principal, observed at `as_of`). See `spec/v1.md` 4.3; the
//// rules are in `lib/price/record.ak`. Take reads the price through the
//// loan validator (`lib/yieldloan/settings.ak`, `read_price`).

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/settings/types.{
  MintRedeemer, SettingsDatum, SpendRedeemer,
}
use price/record

validator price(
  seed: OutputReference,
  admin: Credential,
  token_name: AssetName,
  apply_delay_ms: Int,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, self: Transaction) {
    record.mint(seed, admin, token_name, redeemer, policy_id, self)
  }

  spend(
    datum: Option<SettingsDatum>,
    redeemer: SpendRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    record.spend(admin, apply_delay_ms, datum, redeemer, own_ref, self)
  }

  else(_) {
    fail
  }
}
