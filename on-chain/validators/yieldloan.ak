//// YieldLoan validator. See `spec/yieldloan.md`.
////
//// One script with a mint handler and a spend handler, so the position NFT's
//// policy id equals the script hash. This module only dispatches; the rules
//// live in `lib/yieldloan/`.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use yieldloan/loan
use yieldloan/offer
use yieldloan/position
use yieldloan/tests/fixtures as f
use yieldloan/types.{
  AcceptOffer, Asset, BurnPosition, CancelOffer, ClaimDefault, MintAction,
  MintPosition, PositionDatum, Repay, SpendAction,
}

validator yieldloan(settings_policy: PolicyId, settings_token_name: AssetName) {
  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      MintPosition { seed } ->
        offer.create(
          Asset { policy_id: settings_policy, asset_name: settings_token_name },
          seed,
          policy_id,
          tx,
        )
      BurnPosition -> position.only_burns(tx.mint, policy_id)
    }
  }

  spend(
    datum: Option<PositionDatum>,
    redeemer: SpendAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    let spent = position.spent(own_ref, tx.inputs)
    when redeemer is {
      CancelOffer -> offer.cancel(datum, spent, tx)
      AcceptOffer { max_fee } ->
        offer.accept(
          Asset { policy_id: settings_policy, asset_name: settings_token_name },
          datum,
          max_fee,
          spent,
          tx,
        )
      Repay -> loan.repay(datum, spent, tx)
      ClaimDefault -> loan.claim_default(datum, spent, tx)
    }
  }

  else(_) {
    fail
  }
}

// Dispatch: each redeemer reaches its handler through the compiled entry
// points. The rules themselves are tested in `lib/yieldloan/tests/`. These
// are also the execution-unit figures reported in the status file.

const sp = f.settings_nft.policy_id

const sn = f.settings_nft.asset_name

fn offer_datum() -> PositionDatum {
  types.Offer { terms: f.terms(), expires_at: f.expires_at }
}

test dispatch_mint_position() {
  yieldloan.mint(sp, sn, MintPosition { seed: f.seed }, f.policy, f.create_tx())
}

test dispatch_burn_position() {
  yieldloan.mint(sp, sn, BurnPosition, f.policy, f.cancel_tx())
}

test dispatch_cancel_offer() {
  yieldloan.spend(
    sp,
    sn,
    Some(offer_datum()),
    CancelOffer,
    f.offer_ref,
    f.cancel_tx(),
  )
}

test dispatch_accept_offer() {
  yieldloan.spend(
    sp,
    sn,
    Some(offer_datum()),
    AcceptOffer { max_fee: f.fee() },
    f.offer_ref,
    f.accept_tx(),
  )
}

test dispatch_repay() {
  yieldloan.spend(
    sp,
    sn,
    Some(f.active_datum(f.terms())),
    Repay,
    f.loan_ref,
    f.repay_tx(),
  )
}

test dispatch_claim_default() {
  yieldloan.spend(
    sp,
    sn,
    Some(f.active_datum(f.terms())),
    ClaimDefault,
    f.loan_ref,
    f.claim_tx(),
  )
}

test spend_without_a_datum_fails() fail {
  yieldloan.spend(sp, sn, None, CancelOffer, f.offer_ref, f.cancel_tx())
}

test accept_under_other_settings_parameters_fails() fail {
  yieldloan.spend(
    sp,
    "other settings",
    Some(offer_datum()),
    AcceptOffer { max_fee: f.fee() },
    f.offer_ref,
    f.accept_tx(),
  )
}
