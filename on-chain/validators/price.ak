//// YieldLoan v1 price record: a second ContractsLibrary Settings instance
//// whose `current` value is a `PriceRecord`. See `spec/v1.md` section 4.3.
////
//// INTERFACE STUB (freeze step 0): the signature mirrors
//// `validators/settings.ak` and is frozen. Stream 1b replaces the bodies
//// (reference_mint / reference_spend with an `is_price_record` check).

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/settings/types.{
  MintRedeemer, SettingsDatum, SpendRedeemer,
}

validator price(
  seed: OutputReference,
  admin: Credential,
  token_name: AssetName,
  apply_delay_ms: Int,
) {
  mint(_redeemer: MintRedeemer, _policy_id: PolicyId, _tx: Transaction) {
    trace @"stub: stream 1b implements spec/v1.md 4.3": seed, admin, token_name, apply_delay_ms
    fail
  }

  spend(
    _datum: Option<SettingsDatum>,
    _redeemer: SpendRedeemer,
    _own_ref: OutputReference,
    _tx: Transaction,
  ) {
    trace @"stub: stream 1b implements spec/v1.md 4.3": seed, admin, token_name, apply_delay_ms
    fail
  }

  else(_) {
    fail
  }
}
