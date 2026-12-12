//// YieldLoan v1 loan validator: one script with a mint and a spend handler,
//// so the state, lender and borrower tokens' policy id equals the script hash.
//// See `spec/v1.md` section 4.1 and `docs/v1/STATE_MACHINES.md` section 3.
////
//// This module only dispatches; the rules live in `lib/yieldloan/` (one
//// module per action) and are tested in `lib/yieldloan/tests/`.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Output, OutputReference, Transaction}
use yieldloan/handlers
use yieldloan/tests/fixtures as f
use yieldloan/types.{
  Asset, ByPosition, ClaimDefault, Close, Create, GiveNotice, MintAction,
  PositionDatum, Repay, SetPayouts, SpendAction, StakeTemplate, Take,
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

// Dispatch through the compiled entry points. The rules themselves are tested
// in `lib/yieldloan/tests/`. These tests' execution units, minus the matching
// `fixture_*` test (the cost of building the transaction in the test), are
// the per-action budgets reported in `docs/v1/status/onchain-loan.md`.

const sp = f.settings_nft.policy_id

const sn = f.settings_nft.asset_name

fn spend_with(
  datum: PositionDatum,
  redeemer: SpendAction,
  tx: Transaction,
) -> Bool {
  yieldloan.spend(sp, sn, f.template, Some(datum), redeemer, f.position_ref, tx)
}

fn pays() -> types.LoanTerms {
  types.LoanTerms { ..f.terms(), proceeds_to: Some(f.payee()) }
}

fn keep() -> types.LoanTerms {
  f.terms_with(types.KeepLending { until: f.until })
}

fn renewable() -> types.LoanTerms {
  f.terms_with(types.Renewable)
}

fn principal_payout() -> Output {
  f.tagged(
    f.payee(),
    assets.from_lovelace(2_000_000)
      |> assets.add(
          f.principal.policy_id,
          f.principal.asset_name,
          f.principal_amount,
        ),
  )
}

fn repay_keep_tx() -> Transaction {
  f.repay_tx_for(
    keep(),
    [
      f.output(
        f.offer_address(),
        f.offer_value(),
        types.Offer { terms: keep(), cycle: 1, expires_at: f.until },
      ),
    ],
  )
}

fn repay_pays_tx() -> Transaction {
  f.repay_tx_for(
    pays(),
    [
      f.output(
        f.loan_address(),
        f.reserve_value(),
        f.ended_datum(pays(), 0, types.Nothing),
      ),
      principal_payout(),
    ],
  )
}

fn claim_pays_tx() -> Transaction {
  Transaction {
    ..f.claim_tx(),
    inputs: [f.active_input(pays(), 0)],
    outputs: [
      f.output(
        f.loan_address(),
        f.reserve_value(),
        f.ended_datum(pays(), 0, types.Nothing),
      ),
      f.tagged(f.payee(), assets.from_lovelace(f.collateral)),
    ],
  }
}

fn notice_tx() -> Transaction {
  f.notice_tx(f.take_upper + 100_000, f.due)
}

fn payouts_tx() -> Transaction {
  f.payouts_tx(
    f.offer_address(),
    f.offer_value(),
    f.offer_datum(f.terms(), 0),
    f.offer_datum(pays(), 0),
  )
}

test budget_create() {
  yieldloan.mint(
    sp,
    sn,
    f.template,
    Create { seed: f.seed },
    f.policy,
    f.create_tx(),
  )
}

test budget_take() {
  spend_with(f.offer_datum(f.terms(), 0), Take, f.take_tx())
}

test budget_take_mint() {
  yieldloan.mint(sp, sn, f.template, ByPosition, f.policy, f.take_tx())
}

test budget_repay_proceeds() {
  spend_with(f.active_datum(f.terms(), 0), Repay, f.repay_tx())
}

test budget_repay_payout() {
  spend_with(f.active_datum(pays(), 0), Repay, repay_pays_tx())
}

test budget_repay_repost() {
  spend_with(f.active_datum(keep(), 0), Repay, repay_keep_tx())
}

test budget_claim_keep() {
  spend_with(f.active_datum(f.terms(), 0), ClaimDefault, f.claim_tx())
}

test budget_claim_payout() {
  spend_with(f.active_datum(pays(), 0), ClaimDefault, claim_pays_tx())
}

test budget_notice() {
  spend_with(f.active_datum(renewable(), 0), GiveNotice, notice_tx())
}

test budget_payouts() {
  spend_with(f.offer_datum(f.terms(), 0), SetPayouts, payouts_tx())
}

test budget_close() {
  spend_with(f.offer_datum(f.terms(), 0), Close, f.close_tx())
}

// The cost of building each fixture transaction alone.

test fixture_create() {
  f.create_tx() != transaction.placeholder
}

test fixture_take() {
  f.take_tx() != transaction.placeholder
}

test fixture_repay_proceeds() {
  f.repay_tx() != transaction.placeholder
}

test fixture_repay_payout() {
  repay_pays_tx() != transaction.placeholder
}

test fixture_repay_repost() {
  repay_keep_tx() != transaction.placeholder
}

test fixture_claim_keep() {
  f.claim_tx() != transaction.placeholder
}

test fixture_claim_payout() {
  claim_pays_tx() != transaction.placeholder
}

test fixture_notice() {
  notice_tx() != transaction.placeholder
}

test fixture_payouts() {
  payouts_tx() != transaction.placeholder
}

test fixture_close() {
  f.close_tx() != transaction.placeholder
}

// The parameters are part of the rules.

test spend_without_a_datum_fails() fail {
  yieldloan.spend(sp, sn, f.template, None, Take, f.position_ref, f.take_tx())
}

test take_under_another_settings_nft_fails() fail {
  yieldloan.spend(
    sp,
    "other",
    f.template,
    Some(f.offer_datum(f.terms(), 0)),
    Take,
    f.position_ref,
    f.take_tx(),
  )
}

test create_under_another_stake_template_fails() fail {
  yieldloan.mint(
    sp,
    sn,
    types.StakeTemplate { ..f.template, suffix: #"cccd" },
    Create { seed: f.seed },
    f.policy,
    f.create_tx(),
  )
}
