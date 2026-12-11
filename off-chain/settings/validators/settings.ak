//// The YieldLoan Settings UTxO: the ContractsLibrary Settings contract, with
//// one admin credential for propose and apply. See `spec/yieldloan.md`,
//// Settings value.

use aiken/builtin.{un_constr_data}
use aiken/collection/list
use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/settings/reference.{reference_mint, reference_spend}
use contracts_library/settings/types.{
  MintRedeemer, SettingsDatum, SpendRedeemer,
}

/// A value is admissible when it has the shape of `ProtocolSettings`:
/// constructor 0 with its twelve fields.
fn is_protocol_settings(data: Data) -> Bool {
  let constr = un_constr_data(data)
  constr.1st == 0 && list.length(constr.2nd) == 12
}

validator settings(
  seed: OutputReference,
  admin: Credential,
  token_name: AssetName,
  apply_delay_ms: Int,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, self: Transaction) {
    reference_mint(
      seed,
      admin,
      token_name,
      redeemer,
      policy_id,
      self,
      is_protocol_settings,
    )
  }

  spend(
    datum: Option<SettingsDatum>,
    redeemer: SpendRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    reference_spend(
      admin,
      admin,
      apply_delay_ms,
      datum,
      redeemer,
      own_ref,
      self,
      is_protocol_settings,
    )
  }

  else(_) {
    fail
  }
}
