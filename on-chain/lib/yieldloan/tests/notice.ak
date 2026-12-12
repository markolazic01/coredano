//// oc/notice: GiveNotice (spec 4.1, UC6), checklist SM-N01 to SM-N03, NP-08,
//// NP-09, NP-12, NP-19, EC-06, EC-13 for GiveNotice.

use aiken/interval
use cardano/assets
use cardano/transaction.{Output, Transaction}
use yieldloan/tests/fixtures.{
  active_datum, active_input, active_value, borrower_wallet, clock, collateral,
  foreign, lender_wallet, loan_address, notice_ms, notice_tx, noticed_datum,
  policy, spend, stake, take_upper, term_ms, terms, terms_with, wallet_input,
} as f
use yieldloan/types.{
  Active, GiveNotice, KeepLending, LoanClock, LoanTerms, PositionDatum,
  Renewable,
}

fn renewable() -> LoanTerms {
  terms_with(Renewable)
}

fn notice(tx: Transaction) -> Bool {
  spend(active_datum(renewable(), 0), GiveNotice, tx)
}

/// Notice with the position output replaced.
fn notice_out(o: Output) -> Bool {
  notice(Transaction { ..notice_tx(early(), f.due), outputs: [o] })
}

/// An upper bound well before the first period end minus notice.
fn early() -> Int {
  take_upper + 100_000
}

fn active(
  t: LoanTerms,
  cycle: Int,
  c: Int,
  opened_at: Int,
  due: Option<Int>,
  k: LoanClock,
) -> PositionDatum {
  Active { terms: t, cycle, collateral_lovelace: c, opened_at, due, clock: k }
}

// ## SM-N01: Active, Renewable, due = None (NP-09)

test sm_n01_lender_gives_notice_passes() {
  notice(notice_tx(early(), take_upper + term_ms))
}

test sm_n01_pay_back_fails() fail {
  let t = terms()
  spend(
    active_datum(t, 0),
    GiveNotice,
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [active_input(t, 0), lender_wallet()],
    },
  )
}

test sm_n01_keep_lending_fails() fail {
  let t = terms_with(KeepLending { until: f.until })
  spend(
    active_datum(t, 0),
    GiveNotice,
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [active_input(t, 0), lender_wallet()],
    },
  )
}

test sm_n01_np_09_notice_twice_fails() fail {
  let first = noticed_datum(f.due)
  spend(
    first,
    GiveNotice,
    Transaction {
      ..notice_tx(early(), f.due + term_ms),
      inputs: [
        f.position_input(f.output(loan_address(), active_value(), first)),
        lender_wallet(),
      ],
    },
  )
}

test sm_n01_on_offer_fails() fail {
  spend(f.offer_datum(renewable(), 0), GiveNotice, notice_tx(early(), f.due))
}

test sm_n01_on_ended_fails() fail {
  spend(
    f.ended_datum(renewable(), 0, types.Collateral),
    GiveNotice,
    notice_tx(early(), f.due),
  )
}

test sm_n01_infinite_upper_fails() fail {
  notice(
    Transaction {
      ..notice_tx(early(), f.due),
      validity_range: interval.after(take_upper),
    },
  )
}

test sm_n01_pay_back_without_due_fails() fail {
  let t = terms()
  let datum = active(t, 0, collateral, take_upper, None, clock())
  spend(
    datum,
    GiveNotice,
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [
        f.position_input(f.output(loan_address(), active_value(), datum)),
        lender_wallet(),
      ],
      outputs: [
        f.output(
          loan_address(),
          active_value(),
          active(t, 0, collateral, take_upper, Some(f.due), clock()),
        ),
      ],
    },
  )
}

// ## SM-N02: the lender or the current borrower token is present

test sm_n02_borrower_gives_notice_passes() {
  notice(
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [active_input(renewable(), 0), borrower_wallet(0)],
    },
  )
}

test sm_n02_neither_token_fails() fail {
  notice(
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [
        active_input(renewable(), 0),
        wallet_input(5, f.third_key, assets.from_lovelace(5_000_000)),
      ],
    },
  )
}

test sm_n02_earlier_cycle_borrower_token_fails() fail {
  let t = renewable()
  let datum = active_datum(t, 1)
  spend(
    datum,
    GiveNotice,
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [active_input(t, 1), borrower_wallet(0)],
      outputs: [
        f.output(
          loan_address(),
          active_value(),
          active(t, 1, collateral, take_upper, Some(f.due), clock()),
        ),
      ],
    },
  )
}

test sm_n02_current_cycle_borrower_token_passes() {
  let t = renewable()
  spend(
    active_datum(t, 1),
    GiveNotice,
    Transaction {
      ..notice_tx(early(), f.due),
      inputs: [active_input(t, 1), borrower_wallet(1)],
      outputs: [
        f.output(
          loan_address(),
          active_value(),
          active(t, 1, collateral, take_upper, Some(f.due), clock()),
        ),
      ],
    },
  )
}

test sm_n02_minting_beside_notice_fails() fail {
  notice(
    Transaction {
      ..notice_tx(early(), f.due),
      mint: assets.from_asset(policy, f.state_name(), 1),
    },
  )
}

// ## SM-N03: only due changes, to the first period end >= upper + notice

/// Upper bound such that `upper + notice_ms` lands exactly on period `k`'s end.
fn on_period_end(k: Int) -> Int {
  take_upper + k * term_ms - notice_ms
}

test sm_n03_exactly_on_a_period_end_passes() {
  notice(notice_tx(on_period_end(3), take_upper + 3 * term_ms))
}

test sm_n03_ec_06_one_ms_too_late_lands_on_the_next_period_passes() {
  notice(notice_tx(on_period_end(3) + 1, take_upper + 4 * term_ms))
}

test sm_n03_ec_06_one_ms_too_late_keeping_the_period_fails() fail {
  notice(notice_tx(on_period_end(3) + 1, take_upper + 3 * term_ms))
}

test sm_n03_one_period_early_fails() fail {
  notice(notice_tx(on_period_end(3), take_upper + 2 * term_ms))
}

test sm_n03_one_period_late_fails() fail {
  notice(notice_tx(on_period_end(3), take_upper + 4 * term_ms))
}

test sm_n03_not_a_period_end_fails() fail {
  notice(notice_tx(on_period_end(3), take_upper + 3 * term_ms + 1))
}

test sm_n03_first_period_is_the_earliest_passes() {
  notice(notice_tx(take_upper + 1_000, take_upper + term_ms))
}

test sm_n03_many_periods_later_passes() {
  let upper = take_upper + 10 * term_ms + 5
  notice(notice_tx(upper, take_upper + 11 * term_ms))
}

test sm_n03_np_08_collateral_changed_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value(),
      active(renewable(), 0, collateral - 1, take_upper, Some(f.due), clock()),
    ),
  )
}

test sm_n03_np_08_terms_changed_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value(),
      active(
        LoanTerms { ..renewable(), proceeds_to: Some(f.payee()) },
        0,
        collateral,
        take_upper,
        Some(f.due),
        clock(),
      ),
    ),
  )
}

test sm_n03_np_08_cycle_changed_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value(),
      active(renewable(), 1, collateral, take_upper, Some(f.due), clock()),
    ),
  )
}

test sm_n03_np_08_opened_at_changed_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value(),
      active(
        renewable(),
        0,
        collateral,
        take_upper + term_ms,
        Some(f.due + term_ms),
        clock(),
      ),
    ),
  )
}

test sm_n03_np_08_clock_changed_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value(),
      active(
        renewable(),
        0,
        collateral,
        take_upper,
        Some(f.due),
        LoanClock { ..clock(), grace_ms: 0 },
      ),
    ),
  )
}

test sm_n03_value_changed_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value()
        |> assets.add(assets.ada_policy_id, assets.ada_asset_name, -1),
      noticed_datum(f.due),
    ),
  )
}

test sm_n03_np_11_foreign_token_fails() fail {
  notice_out(
    f.output(
      loan_address(),
      active_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
      noticed_datum(f.due),
    ),
  )
}

test sm_n03_address_changed_fails() fail {
  notice_out(f.output(f.offer_address(), active_value(), noticed_datum(f.due)))
}

test sm_n03_np_12_reference_script_fails() fail {
  notice_out(
    Output {
      ..f.output(loan_address(), active_value(), noticed_datum(f.due)),
      reference_script: Some(stake()),
    },
  )
}

// ## NP-19: notice_ms comes from the loan's clock, not Settings

fn long_notice() -> PositionDatum {
  active(
    renewable(),
    0,
    collateral,
    take_upper,
    None,
    LoanClock { ..clock(), notice_ms: 2 * term_ms },
  )
}

fn notice_long(due_at: Int) -> Bool {
  spend(
    long_notice(),
    GiveNotice,
    Transaction {
      ..notice_tx(early(), due_at),
      inputs: [
        f.position_input(
          f.output(loan_address(), active_value(), long_notice()),
        ),
        lender_wallet(),
      ],
      outputs: [
        f.output(
          loan_address(),
          active_value(),
          active(
            renewable(),
            0,
            collateral,
            take_upper,
            Some(due_at),
            LoanClock { ..clock(), notice_ms: 2 * term_ms },
          ),
        ),
      ],
    },
  )
}

test sm_n03_np_19_clock_notice_decides_passes() {
  notice_long(take_upper + 3 * term_ms)
}

test sm_n03_np_19_settings_notice_ignored_fails() fail {
  notice_long(take_upper + term_ms)
}

// ## EC-13

test sm_n01_ec_13_notice_ignores_paused_settings_passes() {
  notice(
    Transaction {
      ..notice_tx(early(), f.due),
      reference_inputs: [
        f.settings_input(
          types.ProtocolSettings { ..f.protocol_settings(), paused: True },
        ),
      ],
    },
  )
}

// ## SM-N03: a notice can never push the due date more than one period

/// A notice with `[lower, upper)`, due at the first period end after
/// `upper + notice_ms`.
fn notice_range(lower: Int, upper: Int) -> Bool {
  notice(
    Transaction {
      ..notice_tx(upper, take_upper + 2 * term_ms),
      validity_range: f.range(lower, upper),
    },
  )
}

test sm_n03_range_one_term_wide_passes() {
  // upper + notice = take_upper + term + 2_000 + 120_000: period 2 ends after.
  notice_range(take_upper + 2_000, take_upper + term_ms + 2_000)
}

test sm_n03_range_wider_than_a_term_fails() fail {
  notice_range(take_upper + 1_999, take_upper + term_ms + 2_000)
}

/// The griefing this rule stops: an upper bound decades ahead would set a due
/// date decades ahead, and the other side could never give notice again.
test sm_n03_far_future_upper_bound_fails() fail {
  let upper = take_upper + 1_000 * term_ms
  notice(
    Transaction {
      ..notice_tx(upper, take_upper + 1_001 * term_ms),
      validity_range: f.range(take_upper + 1_000, upper),
    },
  )
}

test sm_n03_infinite_lower_fails() fail {
  notice(
    Transaction {
      ..notice_tx(early(), f.due),
      validity_range: interval.before(early()),
    },
  )
}

test np_09_first_notice_passes() {
  notice(notice_tx(early(), f.due))
}
