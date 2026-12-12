//// YieldLoan v1 stake script, one instance per position: the stake
//// credential of the position's collateral. See `spec/v1.md` section 4.2.
////
//// INTERFACE STUB (freeze step 0): the signature and the parameter order are
//// frozen; the loan validator computes this script's hash from a template
//// cut around `loan_policy` and `position_id` (`docs/v1/INTERFACES.md`
//// section 1.4), so the order must not change. Stream 1b replaces the
//// bodies; until then every handler refuses.

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use yieldloan/types.{PositionId, StakeAction}

validator stake(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  loan_policy: PolicyId,
  position_id: PositionId,
) {
  publish(_redeemer: StakeAction, _certificate: Certificate, _tx: Transaction) {
    trace @"stub: stream 1b implements spec/v1.md 4.2": settings_policy, settings_token_name, loan_policy, position_id
    fail
  }

  withdraw(_redeemer: StakeAction, _account: Credential, _tx: Transaction) {
    trace @"stub: stream 1b implements spec/v1.md 4.2": settings_policy, settings_token_name, loan_policy, position_id
    fail
  }

  else(_) {
    fail
  }
}
