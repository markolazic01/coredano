//// YieldLoan v1 loan validator: one script with a mint and a spend handler,
//// so the state, lender and borrower tokens' policy id equals the script hash.
//// See `spec/v1.md` section 4.1 and `docs/v1/STATE_MACHINES.md`.
////
//// INTERFACE STUB (freeze step 0): the signature, parameters and redeemer
//// types are frozen (`docs/v1/INTERFACES.md` section 1). Stream 1a replaces
//// the bodies with the rules; until then every handler refuses.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use yieldloan/types.{MintAction, PositionDatum, SpendAction, StakeTemplate}

validator yieldloan(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  stake_template: StakeTemplate,
) {
  mint(_redeemer: MintAction, _policy_id: PolicyId, _tx: Transaction) {
    trace @"stub: stream 1a implements spec/v1.md 4.1": settings_policy, settings_token_name, stake_template
    fail
  }

  spend(
    _datum: Option<PositionDatum>,
    _redeemer: SpendAction,
    _own_ref: OutputReference,
    _tx: Transaction,
  ) {
    trace @"stub: stream 1a implements spec/v1.md 4.1": settings_policy, settings_token_name, stake_template
    fail
  }

  else(_) {
    fail
  }
}
