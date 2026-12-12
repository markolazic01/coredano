//// YieldLoan v1 loan validator: one script with a mint and a spend handler,
//// so the state, lender and borrower tokens' policy id equals the script hash.
//// See `spec/v1.md` section 4.1 and `docs/v1/STATE_MACHINES.md` section 3.
////
//// This module only dispatches; the rules live in `lib/yieldloan/` (one
//// module per action) and are tested in `lib/yieldloan/tests/`.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use yieldloan/handlers
use yieldloan/types.{
  Asset, MintAction, PositionDatum, SpendAction, StakeTemplate,
}

validator yieldloan(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  stake_template: StakeTemplate,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    handlers.mint(
      Asset { policy_id: settings_policy, asset_name: settings_token_name },
      stake_template,
      redeemer,
      policy_id,
      tx,
    )
  }

  spend(
    datum: Option<PositionDatum>,
    redeemer: SpendAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    handlers.spend(
      Asset { policy_id: settings_policy, asset_name: settings_token_name },
      stake_template,
      datum,
      redeemer,
      own_ref,
      tx,
    )
  }

  else(_) {
    fail
  }
}
