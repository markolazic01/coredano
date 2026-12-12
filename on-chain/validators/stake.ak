//// YieldLoan v1 stake script, one instance per position: the stake
//// credential of the position's collateral. See `spec/v1.md` section 4.2;
//// the rules live in `lib/stake/script.ak`.
////
//// The parameter order is frozen: the loan validator computes this script's
//// hash from a template cut around `loan_policy` and `position_id`
//// (`docs/v1/INTERFACES.md` section 1.4, `lib/stake/template.ak`).

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use stake/script.{Params}
use yieldloan/types.{PositionId, StakeAction}

validator stake(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  loan_policy: PolicyId,
  position_id: PositionId,
) {
  publish(redeemer: StakeAction, certificate: Certificate, self: Transaction) {
    script.publish(
      Params { settings_policy, settings_token_name, loan_policy, position_id },
      redeemer,
      certificate,
      self,
    )
  }

  withdraw(redeemer: StakeAction, account: Credential, self: Transaction) {
    script.withdraw(
      Params { settings_policy, settings_token_name, loan_policy, position_id },
      redeemer,
      account,
      self,
    )
  }

  else(_) {
    fail
  }
}
