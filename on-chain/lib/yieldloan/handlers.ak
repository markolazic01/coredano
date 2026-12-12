//// The loan validator's two handlers, as plain functions so the tests in
//// `lib/yieldloan/tests/` run exactly what the validator runs. See
//// `spec/v1.md` 4.1 and `docs/v1/STATE_MACHINES.md` section 3.

use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use yieldloan/claim
use yieldloan/close
use yieldloan/create
use yieldloan/guard.{require}
use yieldloan/notice
use yieldloan/payouts
use yieldloan/position
use yieldloan/repay
use yieldloan/take
use yieldloan/types.{
  Asset, ByPosition, ClaimDefault, Close, Create, GiveNotice, MintAction,
  PositionDatum, Repay, SetPayouts, SpendAction, StakeTemplate, Take,
}

/// Mint handler: `Create` checks a new position; `ByPosition` passes only when
/// a position is spent, whose spend handler checks the exact mint (SM-G03).
pub fn mint(
  settings_nft: Asset,
  template: StakeTemplate,
  redeemer: MintAction,
  policy: PolicyId,
  tx: Transaction,
) -> Bool {
  when redeemer is {
    Create { seed } -> create.validate(settings_nft, template, seed, policy, tx)
    ByPosition ->
      require(
        position.is_spent(tx.inputs, policy),
        @"mint: ByPosition needs a spent position",
      )
  }
}

/// Spend handler: the position's shared checks (`position.spent`), then the
/// action's rules.
pub fn spend(
  settings_nft: Asset,
  template: StakeTemplate,
  datum: Option<PositionDatum>,
  redeemer: SpendAction,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  let datum = when datum is {
    Some(datum) -> datum
    None -> fail @"spend: the position has a datum"
  }
  let p = position.spent(own_ref, tx.inputs)
  when redeemer is {
    Take -> take.validate(settings_nft, template, datum, p, tx)
    Repay -> repay.validate(template, datum, p, tx)
    ClaimDefault -> claim.validate(template, datum, p, tx)
    GiveNotice -> notice.validate(datum, p, tx)
    SetPayouts -> payouts.validate(datum, p, tx)
    Close -> close.validate(template, datum, p, tx)
  }
}
