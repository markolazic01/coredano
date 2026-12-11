//// YieldLoan validator. See `spec/yieldloan.md`.
////
//// One script with a mint handler and a spend handler, so the position NFT's
//// policy id equals the script hash.
////
//// This is the skeleton: the parameters, datum and redeemers are final, and
//// every action is rejected until its rules are implemented.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use yieldloan/types.{
  AcceptOffer, BurnPosition, CancelOffer, ClaimDefault, MintAction, MintPosition,
  PositionDatum, Repay, SpendAction,
}

validator yieldloan(settings_policy: PolicyId, settings_token_name: AssetName) {
  mint(redeemer: MintAction, _policy_id: PolicyId, _tx: Transaction) {
    when redeemer is {
      MintPosition { .. } -> fail @"create offer: not implemented"
      BurnPosition -> fail @"burn: not implemented"
    }
  }

  spend(
    datum: Option<PositionDatum>,
    redeemer: SpendAction,
    _own_ref: OutputReference,
    _tx: Transaction,
  ) {
    expect Some(_position) = datum
    when redeemer is {
      CancelOffer -> fail @"cancel offer: not implemented"
      AcceptOffer { .. } -> fail @"accept offer: not implemented"
      Repay -> fail @"repay: not implemented"
      ClaimDefault -> fail @"claim default: not implemented"
    }
  }

  else(_) {
    fail
  }
}
