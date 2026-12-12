//// oc/repay: Repay (spec 4.1, UC4, UC5), checklist SM-R01 to SM-R08, NP-03,
//// NP-04, NP-05, NP-10, NP-11, NP-12, NP-19, EC-04, EC-07, EC-12, EC-13 for
//// Repay.

use aiken/interval
use cardano/address.{Script}
use cardano/assets
use cardano/certificate.{AlwaysAbstain, DelegateBoth, DelegateCredential}
use cardano/transaction.{Output, Transaction}
use yieldloan/tests/fixtures.{
  abstain, active_datum, active_input, borrower_key, borrower_name,
  borrower_wallet, claim_from, collateral, due, ended_datum, foreign,
  key_address, loan_address, noticed_datum, offer_address, offer_value, payee,
  policy, principal, principal_amount, proceeds_value, range, repay_from,
  repay_tx, repay_tx_for, reserve_value, spend, stake, state_name, tagged, terms,
  terms_with, until, vote_drep,
} as f
use yieldloan/types.{
  Active, Collateral, KeepLending, LoanClock, LoanTerms, Nothing, Offer,
  PositionDatum, Proceeds, Renewable, Repay,
}

fn repay(tx: Transaction) -> Bool {
  spend(active_datum(terms(), 0), Repay, tx)
}

fn repay_for(t: LoanTerms, outputs: List<Output>) -> Bool {
  spend(active_datum(t, 0), Repay, repay_tx_for(t, outputs))
}

fn repay_in(lower: Int, upper: Int) -> Bool {
  repay(Transaction { ..repay_tx(), validity_range: range(lower, upper) })
}

fn to_borrower() -> Output {
  f.pay(key_address(borrower_key), assets.from_lovelace(collateral))
}

fn ended(t: LoanTerms, holds: types.Holding, value: assets.Assets) -> Output {
  f.output(loan_address(), value, ended_datum(t, 0, holds))
}

fn principal_value(amount: Int) -> assets.Assets {
  assets.from_lovelace(2_000_000)
    |> assets.add(principal.policy_id, principal.asset_name, amount)
}

// ## SM-R01: spends Active with a due date

test sm_r01_repay_passes() {
  repay(repay_tx())
}

test sm_r01_repay_on_offer_fails() fail {
  spend(f.offer_datum(terms(), 0), Repay, repay_tx())
}

test sm_r01_repay_on_ended_fails() fail {
  spend(ended_datum(terms(), 0, Collateral), Repay, repay_tx())
}

test sm_r01_renewable_without_notice_fails() fail {
  let t = terms_with(Renewable)
  spend(
    active_datum(t, 0),
    Repay,
    repay_tx_for(t, [ended(t, Proceeds, proceeds_value()), to_borrower()]),
  )
}

test sm_r01_renewable_after_notice_passes() {
  let t = terms_with(Renewable)
  let tx = Transaction {
    ..repay_tx(),
    inputs: [
      f.position_input(
        f.output(loan_address(), f.active_value(), noticed_datum(due)),
      ),
      borrower_wallet(0),
    ],
    outputs: [ended(t, Proceeds, proceeds_value()), to_borrower()],
  }
  spend(noticed_datum(due), Repay, tx)
}

// ## SM-R02: inside [due - repay_window, due + grace) (NP-03, EC-04)

test sm_r02_at_window_open_passes() {
  repay_in(repay_from, repay_from + 1_000)
}

test sm_r02_np_03_one_ms_before_window_fails() fail {
  repay_in(repay_from - 1, repay_from + 1_000)
}

test sm_r02_ec_04_last_slot_passes() {
  repay_in(claim_from - 1_000, claim_from)
}

test sm_r02_ec_04_np_03_one_ms_after_grace_fails() fail {
  repay_in(claim_from - 1_000, claim_from + 1)
}

test sm_r02_ec_04_one_slot_after_grace_fails() fail {
  repay_in(claim_from, claim_from + 1_000)
}

test sm_r02_infinite_lower_fails() fail {
  repay(
    Transaction { ..repay_tx(), validity_range: interval.before(claim_from) },
  )
}

test sm_r02_infinite_upper_fails() fail {
  repay(
    Transaction { ..repay_tx(), validity_range: interval.after(repay_from) },
  )
}

test sm_r02_inclusive_upper_at_grace_end_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      validity_range: interval.between(claim_from - 1_000, claim_from),
    },
  )
}

// ## SM-R03: burns exactly -1 borrower token of this cycle (NP-04, NP-05)

test sm_r03_np_04_no_burn_fails() fail {
  repay(Transaction { ..repay_tx(), mint: assets.zero })
}

test sm_r03_np_05_burn_of_another_cycle_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      mint: assets.from_asset(policy, borrower_name(1), -1),
    },
  )
}

test sm_r03_burn_of_the_state_token_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      mint: repay_tx().mint |> assets.add(policy, state_name(), -1),
    },
  )
}

test sm_r03_burn_of_the_lender_token_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      mint: repay_tx().mint |> assets.add(policy, f.lender_name(), -1),
    },
  )
}

test sm_r03_mint_instead_of_burn_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      mint: assets.from_asset(policy, borrower_name(0), 1),
    },
  )
}

/// EC-12: a KeepLending position reposted (cycle 1) and taken again; the
/// cycle-0 borrower token cannot repay the cycle-1 loan.
test sm_r03_ec_12_np_05_old_borrower_token_fails() fail {
  let t = terms_with(KeepLending { until })
  spend(
    active_datum(t, 1),
    Repay,
    Transaction {
      ..repay_tx(),
      inputs: [active_input(t, 1), borrower_wallet(0)],
      outputs: [
        f.output(
          offer_address(),
          offer_value(),
          Offer { terms: t, cycle: 2, expires_at: until },
        ),
        to_borrower(),
      ],
      mint: assets.from_asset(policy, borrower_name(0), -1),
    },
  )
}

test sm_r03_ec_12_current_borrower_token_passes() {
  let t = terms_with(KeepLending { until })
  spend(
    active_datum(t, 1),
    Repay,
    Transaction {
      ..repay_tx(),
      inputs: [active_input(t, 1), borrower_wallet(1)],
      outputs: [
        f.output(
          offer_address(),
          offer_value(),
          Offer { terms: t, cycle: 2, expires_at: until },
        ),
        to_borrower(),
      ],
      mint: assets.from_asset(policy, borrower_name(1), -1),
    },
  )
}

// ## SM-R04: KeepLending and upper < until reposts (NP-10, EC-07)

fn keep() -> LoanTerms {
  terms_with(KeepLending { until })
}

fn repost(cycle: Int, expires_at: Int) -> Output {
  f.output(
    offer_address(),
    offer_value(),
    Offer { terms: keep(), cycle, expires_at },
  )
}

test sm_r04_keep_lending_reposts_passes() {
  repay_for(keep(), [repost(1, until), to_borrower()])
}

test sm_r04_wrong_cycle_fails() fail {
  repay_for(keep(), [repost(0, until), to_borrower()])
}

test sm_r04_wrong_expires_at_fails() fail {
  repay_for(keep(), [repost(1, until + 1), to_borrower()])
}

test sm_r04_principal_short_fails() fail {
  repay_for(
    keep(),
    [
      f.output(
        offer_address(),
        offer_value()
          |> assets.add(principal.policy_id, principal.asset_name, -1),
        Offer { terms: keep(), cycle: 1, expires_at: until },
      ),
      to_borrower(),
    ],
  )
}

test sm_r04_ended_instead_of_repost_fails() fail {
  repay_for(keep(), [ended(keep(), Proceeds, proceeds_value()), to_borrower()])
}

test sm_r04_repost_at_the_base_address_fails() fail {
  repay_for(
    keep(),
    [
      f.output(
        loan_address(),
        offer_value(),
        Offer { terms: keep(), cycle: 1, expires_at: until },
      ),
      to_borrower(),
    ],
  )
}

test sm_r04_np_11_foreign_token_in_repost_fails() fail {
  repay_for(
    keep(),
    [
      f.output(
        offer_address(),
        offer_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
        Offer { terms: keep(), cycle: 1, expires_at: until },
      ),
      to_borrower(),
    ],
  )
}

test sm_r04_keep_lending_with_proceeds_to_still_reposts_passes() {
  let t = LoanTerms { ..keep(), proceeds_to: Some(payee()) }
  repay_for(
    t,
    [
      f.output(
        offer_address(),
        offer_value(),
        Offer { terms: t, cycle: 1, expires_at: until },
      ),
      to_borrower(),
    ],
  )
}

/// `until` inside the repay window: `[repay_from, until)` reposts.
fn keep_until(u: Int) -> LoanTerms {
  terms_with(KeepLending { until: u })
}

fn repay_keep_until(u: Int, upper: Int, outputs: List<Output>) -> Bool {
  let t = keep_until(u)
  spend(
    active_datum(t, 0),
    Repay,
    Transaction {
      ..repay_tx_for(t, outputs),
      validity_range: range(repay_from, upper),
    },
  )
}

test sm_r04_ec_07_upper_before_until_reposts_passes() {
  let u = due
  repay_keep_until(
    u,
    u - 1,
    [
      f.output(
        offer_address(),
        offer_value(),
        Offer { terms: keep_until(u), cycle: 1, expires_at: u },
      ),
      to_borrower(),
    ],
  )
}

test sm_r04_ec_07_upper_before_until_must_repost_fails() fail {
  let u = due
  repay_keep_until(
    u,
    u - 1,
    [ended(keep_until(u), Proceeds, proceeds_value()), to_borrower()],
  )
}

test sm_r04_ec_07_np_10_upper_at_until_ends_passes() {
  let u = due
  repay_keep_until(
    u,
    u,
    [ended(keep_until(u), Proceeds, proceeds_value()), to_borrower()],
  )
}

test sm_r04_ec_07_np_10_upper_at_until_reposting_fails() fail {
  let u = due
  repay_keep_until(
    u,
    u,
    [
      f.output(
        offer_address(),
        offer_value(),
        Offer { terms: keep_until(u), cycle: 1, expires_at: u },
      ),
      to_borrower(),
    ],
  )
}

test sm_r04_np_10_after_until_reposting_fails() fail {
  let u = repay_from
  repay_keep_until(
    u,
    repay_from + 1_000,
    [
      f.output(
        offer_address(),
        offer_value(),
        Offer { terms: keep_until(u), cycle: 1, expires_at: u },
      ),
      to_borrower(),
    ],
  )
}

// ## SM-R05: proceeds_to = Some(a): tagged payout, Ended { Nothing }

fn pays_terms() -> LoanTerms {
  LoanTerms { ..terms(), proceeds_to: Some(payee()) }
}

test sm_r05_tagged_payout_passes() {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(payee(), principal_value(principal_amount)),
      to_borrower(),
    ],
  )
}

test sm_r05_untagged_payout_fails() fail {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Nothing, reserve_value()),
      f.pay(payee(), principal_value(principal_amount)),
      to_borrower(),
    ],
  )
}

test sm_r05_short_payout_fails() fail {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(payee(), principal_value(principal_amount - 1)),
      to_borrower(),
    ],
  )
}

test sm_r05_payout_to_another_address_fails() fail {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(key_address(f.third_key), principal_value(principal_amount)),
      to_borrower(),
    ],
  )
}

test sm_r05_foreign_token_in_payout_fails() fail {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(
        payee(),
        principal_value(principal_amount)
          |> assets.add(foreign.policy_id, foreign.asset_name, 1),
      ),
      to_borrower(),
    ],
  )
}

test sm_r05_principal_also_kept_fails() fail {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Nothing, proceeds_value()),
      tagged(payee(), principal_value(principal_amount)),
      to_borrower(),
    ],
  )
}

test sm_r05_holds_proceeds_with_payout_fails() fail {
  repay_for(
    pays_terms(),
    [
      ended(pays_terms(), Proceeds, reserve_value()),
      tagged(payee(), principal_value(principal_amount)),
      to_borrower(),
    ],
  )
}

// ## SM-R06: otherwise Ended { Proceeds } holding the principal

test sm_r06_principal_short_fails() fail {
  repay_for(
    terms(),
    [
      ended(
        terms(),
        Proceeds,
        proceeds_value()
          |> assets.add(principal.policy_id, principal.asset_name, -1),
      ),
      to_borrower(),
    ],
  )
}

test sm_r06_holds_nothing_fails() fail {
  repay_for(terms(), [ended(terms(), Nothing, proceeds_value()), to_borrower()])
}

test sm_r06_holds_collateral_fails() fail {
  repay_for(
    terms(),
    [ended(terms(), Collateral, proceeds_value()), to_borrower()],
  )
}

test sm_r06_reserve_taken_fails() fail {
  repay_for(
    terms(),
    [
      ended(
        terms(),
        Proceeds,
        proceeds_value()
          |> assets.add(assets.ada_policy_id, assets.ada_asset_name, -1),
      ),
      to_borrower(),
    ],
  )
}

test sm_r06_ended_at_the_enterprise_address_fails() fail {
  repay_for(
    terms(),
    [
      f.output(
        offer_address(),
        proceeds_value(),
        ended_datum(terms(), 0, Proceeds),
      ),
      to_borrower(),
    ],
  )
}

test sm_r06_np_11_foreign_token_fails() fail {
  repay_for(
    terms(),
    [
      ended(
        terms(),
        Proceeds,
        proceeds_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
      ),
      to_borrower(),
    ],
  )
}

test sm_r06_np_12_reference_script_fails() fail {
  repay_for(
    terms(),
    [
      Output {
        ..ended(terms(), Proceeds, proceeds_value()),
        reference_script: Some(stake()),
      },
      to_borrower(),
    ],
  )
}

test sm_r06_cycle_changed_fails() fail {
  repay_for(
    terms(),
    [
      f.output(
        loan_address(),
        proceeds_value(),
        ended_datum(terms(), 1, Proceeds),
      ),
      to_borrower(),
    ],
  )
}

// ## SM-R07: the vote is reset to AlwaysAbstain

test sm_r07_missing_cert_fails() fail {
  repay(Transaction { ..repay_tx(), certificates: [] })
}

test sm_r07_vote_to_a_drep_fails() fail {
  repay(Transaction { ..repay_tx(), certificates: [vote_drep(stake())] })
}

test sm_r07_abstain_then_drep_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      certificates: [abstain(stake()), vote_drep(stake())],
    },
  )
}

test sm_r07_abstain_of_another_credential_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      certificates: [
        abstain(#"00112233445566778899aabbccddeeff00112233445566778899aabb"),
      ],
    },
  )
}

test sm_r07_combined_cert_with_abstain_passes() {
  repay(
    Transaction {
      ..repay_tx(),
      certificates: [
        DelegateCredential {
          credential: Script(stake()),
          delegate: DelegateBoth {
            stake_pool: f.pool_id,
            delegate_representative: AlwaysAbstain,
          },
        },
      ],
    },
  )
}

// ## SM-R08: the collateral goes anywhere

test sm_r08_collateral_to_a_third_address_passes() {
  repay_for(
    terms(),
    [
      ended(terms(), Proceeds, proceeds_value()),
      f.pay(key_address(f.third_key), assets.from_lovelace(collateral)),
    ],
  )
}

// ## NP-19 and EC-13: the running loan's clock, not Settings, decides

fn long_grace() -> PositionDatum {
  Active {
    terms: terms(),
    cycle: 0,
    collateral_lovelace: collateral,
    opened_at: f.take_upper,
    due: Some(due),
    clock: LoanClock { ..f.clock(), grace_ms: 600_000 },
  }
}

fn repay_long_grace(upper: Int) -> Bool {
  spend(
    long_grace(),
    Repay,
    Transaction {
      ..repay_tx(),
      inputs: [
        f.position_input(
          f.output(loan_address(), f.active_value(), long_grace()),
        ),
        borrower_wallet(0),
      ],
      validity_range: range(upper - 1_000, upper),
    },
  )
}

test sm_r02_np_19_clock_grace_decides_passes() {
  repay_long_grace(due + 600_000)
}

test sm_r02_np_19_clock_grace_decides_fails() fail {
  repay_long_grace(due + 600_001)
}

test sm_r01_ec_13_repay_ignores_paused_settings_passes() {
  repay(
    Transaction {
      ..repay_tx(),
      reference_inputs: [
        f.settings_input(
          types.ProtocolSettings { ..f.protocol_settings(), paused: True },
        ),
      ],
    },
  )
}

// Passing counterparts of the never-possible items checked at Repay.

test sm_r06_ended_proceeds_holds_the_principal_passes() {
  repay_for(
    terms(),
    [ended(terms(), Proceeds, proceeds_value()), to_borrower()],
  )
}

test np_03_repay_inside_the_window_passes() {
  repay_in(repay_from, claim_from)
}

test np_04_repay_burning_the_borrower_token_passes() {
  repay(repay_tx())
}

test np_05_current_cycle_borrower_token_repays_passes() {
  let t = keep()
  spend(
    active_datum(t, 1),
    Repay,
    Transaction {
      ..repay_tx(),
      inputs: [active_input(t, 1), borrower_wallet(1)],
      outputs: [repost(2, until), to_borrower()],
      mint: assets.from_asset(policy, borrower_name(1), -1),
    },
  )
}
