//// oc/take: Take (spec 4.1 and 4.3, UC2), checklist SM-T01 to SM-T09, NP-01,
//// NP-02, NP-11, NP-12, NP-18, EC-01, EC-02, EC-13 for Take.

use aiken/collection/list
use aiken/interval.{Finite, Interval, IntervalBound, NegativeInfinity}
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{Output, Transaction}
use yieldloan/tests/fixtures.{
  active_datum, borrower_key, borrower_name, clock, collateral, due, expires_at,
  foreign, key_address, loan_address, offer_datum, policy, price, price_input,
  price_input_with, price_nft, principal, principal_amount, protocol_settings,
  range, reserve, settings_input, settings_input_with, settings_nft, spend,
  stake, state_name, take_lower, take_tx, take_tx_for, take_tx_out, take_upper,
  term_ms, terms, terms_with, treasury_address,
} as f
use yieldloan/types.{
  Active, Asset, Ended, KeepLending, LoanClock, LoanTerms, Nothing,
  PositionDatum, PriceRecord, ProtocolSettings, Renewable, Take,
}

fn take(tx: Transaction) -> Bool {
  spend(offer_datum(terms(), 0), Take, tx)
}

fn active(
  t: LoanTerms,
  cycle: Int,
  c: Int,
  opened_at: Int,
  due_at: Option<Int>,
  k: LoanClock,
) -> PositionDatum {
  Active {
    terms: t,
    cycle,
    collateral_lovelace: c,
    opened_at,
    due: due_at,
    clock: k,
  }
}

fn value_with(lovelace: Int) -> Assets {
  assets.from_lovelace(lovelace) |> assets.add(policy, state_name(), 1)
}

/// Take whose Active output is `datum` holding `lovelace` at the loan
/// address.
fn take_out(datum: PositionDatum, lovelace: Int) -> Bool {
  take(take_tx_out(f.output(loan_address(), value_with(lovelace), datum)))
}

/// Take with price `record`; the Active output holds `c` collateral.
fn take_at_price(record: PriceRecord, c: Int) -> Bool {
  let tx = take_tx_out(
    f.output(
      loan_address(),
      value_with(c + reserve),
      active(terms(), 0, c, take_upper, Some(due), clock()),
    ),
  )
  take(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input(record),
      ],
    },
  )
}

fn take_with_settings(s: ProtocolSettings) -> Bool {
  take(
    Transaction {
      ..take_tx(),
      reference_inputs: [settings_input(s), price_input(price())],
    },
  )
}

// ## SM-T01: spends an Offer only

test sm_t01_take_passes() {
  take(take_tx())
}

test sm_t01_take_on_active_fails() fail {
  spend(active_datum(terms(), 0), Take, take_tx())
}

test sm_t01_take_on_ended_fails() fail {
  spend(Ended { terms: terms(), cycle: 0, holds: Nothing }, Take, take_tx())
}

// ## SM-T02: before expires_at, finite and narrow range

test sm_t02_upper_at_expires_at_passes() {
  let tx = take_tx()
  let t = terms()
  let opened = expires_at
  let lower = expires_at - 120_000
  spend(
    offer_datum(t, 0),
    Take,
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input(PriceRecord { ..price(), as_of: lower }),
      ],
      outputs: [
        f.output(
          loan_address(),
          value_with(collateral + reserve),
          active(t, 0, collateral, opened, Some(opened + term_ms), clock()),
        ),
        ..list.drop(tx.outputs, 1)
      ],
      validity_range: range(lower, opened),
    },
  )
}

test sm_t02_upper_after_expires_at_fails() fail {
  let tx = take_tx()
  let t = terms()
  let opened = expires_at + 1
  let lower = opened - 120_000
  spend(
    offer_datum(t, 0),
    Take,
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input(PriceRecord { ..price(), as_of: lower }),
      ],
      outputs: [
        f.output(
          loan_address(),
          value_with(collateral + reserve),
          active(t, 0, collateral, opened, Some(opened + term_ms), clock()),
        ),
        ..list.drop(tx.outputs, 1)
      ],
      validity_range: range(lower, opened),
    },
  )
}

test sm_t02_infinite_lower_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      validity_range: Interval {
        lower_bound: IntervalBound {
          bound_type: NegativeInfinity,
          is_inclusive: True,
        },
        upper_bound: IntervalBound {
          bound_type: Finite(take_upper),
          is_inclusive: False,
        },
      },
    },
  )
}

test sm_t02_infinite_upper_fails() fail {
  take(Transaction { ..take_tx(), validity_range: interval.after(take_lower) })
}

test sm_t02_range_at_max_validity_passes() {
  let lower = take_upper - protocol_settings().max_validity_ms
  let tx = take_tx()
  take(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input(PriceRecord { ..price(), as_of: lower }),
      ],
      validity_range: range(lower, take_upper),
    },
  )
}

test sm_t02_range_wider_than_max_validity_fails() fail {
  let lower = take_upper - protocol_settings().max_validity_ms - 1
  let tx = take_tx()
  take(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input(PriceRecord { ..price(), as_of: lower }),
      ],
      validity_range: range(lower, take_upper),
    },
  )
}

// ## SM-T03: Settings authentic and not paused (EC-13 for Take)

test sm_t03_ec_13_paused_fails() fail {
  take_with_settings(ProtocolSettings { ..protocol_settings(), paused: True })
}

test sm_t03_fake_settings_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      reference_inputs: [
        settings_input_with(
          protocol_settings(),
          Asset { ..settings_nft, asset_name: "fake" },
        ),
        price_input(price()),
      ],
    },
  )
}

test sm_t03_no_settings_fails() fail {
  take(Transaction { ..take_tx(), reference_inputs: [price_input(price())] })
}

test sm_t03_unpaused_passes() {
  take_with_settings(ProtocolSettings { ..protocol_settings(), version: 9 })
}

// ## SM-T04: the price record (EC-01, EC-02, NP-18)

test sm_t04_np_18_no_price_input_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      reference_inputs: [settings_input(protocol_settings())],
    },
  )
}

test sm_t04_np_18_fake_price_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input_with(price(), Asset { ..price_nft, asset_name: "fake" }),
      ],
    },
  )
}

test sm_t04_ec_01_price_at_max_age_passes() {
  take_at_price(
    PriceRecord {
      ..price(),
      as_of: take_lower - protocol_settings().max_price_age_ms,
    },
    collateral,
  )
}

test sm_t04_ec_01_price_stale_by_1_ms_fails() fail {
  take_at_price(
    PriceRecord {
      ..price(),
      as_of: take_lower - protocol_settings().max_price_age_ms - 1,
    },
    collateral,
  )
}

test sm_t04_price_as_of_lower_passes() {
  take_at_price(PriceRecord { ..price(), as_of: take_lower }, collateral)
}

test sm_t04_price_from_the_future_fails() fail {
  take_at_price(PriceRecord { ..price(), as_of: take_lower + 1 }, collateral)
}

/// At min_price (0.01 tUSDC per ADA): 100 * 3 / 0.01 = 30_000 ADA.
test sm_t04_ec_02_price_at_min_passes() {
  take_at_price(PriceRecord { ..price(), num: 10_000, den: 1 }, 30_000_000_000)
}

test sm_t04_ec_02_price_below_min_fails() fail {
  take_at_price(PriceRecord { ..price(), num: 99_999, den: 10 }, 30_003_000_301)
}

/// At max_price (100 tUSDC per ADA): 100 * 3 / 100 = 3 ADA.
test sm_t04_ec_02_price_at_max_passes() {
  take_at_price(PriceRecord { ..price(), num: 100_000_000, den: 1 }, 3_000_000)
}

test sm_t04_ec_02_price_above_max_fails() fail {
  take_at_price(
    PriceRecord { ..price(), num: 1_000_000_001, den: 10 },
    2_999_999,
  )
}

test sm_t04_zero_num_fails() fail {
  take_at_price(PriceRecord { ..price(), num: 0 }, collateral)
}

test sm_t04_zero_den_fails() fail {
  take_at_price(PriceRecord { ..price(), den: 0 }, collateral)
}

test sm_t04_negative_price_fails() fail {
  take_at_price(PriceRecord { ..price(), num: -500_000, den: -1 }, collateral)
}

test sm_t04_price_as_a_fraction_passes() {
  // 0.7 tUSDC per ADA as 7/10 of a million: ceil(3e18 / 7e9).
  take_at_price(PriceRecord { ..price(), num: 7_000_000, den: 10 }, 428_571_429)
}

// ## SM-T05: collateral = max(floor, ceil(ratio at price))

test sm_t05_collateral_one_lovelace_less_fails() fail {
  take_at_price(price(), collateral - 1)
}

test sm_t05_collateral_one_lovelace_more_fails() fail {
  take_at_price(price(), collateral + 1)
}

test sm_t05_floor_rounding_fails() fail {
  take_at_price(PriceRecord { ..price(), num: 7_000_000, den: 10 }, 428_571_428)
}

fn floored_terms() -> LoanTerms {
  LoanTerms { ..terms(), min_collateral_lovelace: 1_000_000_000 }
}

fn take_floored(c: Int) -> Bool {
  let t = floored_terms()
  let tx = take_tx_for(t, 0)
  expect [_, borrower_out] = tx.outputs
  spend(
    offer_datum(t, 0),
    Take,
    Transaction {
      ..tx,
      outputs: [
        f.output(
          loan_address(),
          value_with(c + reserve),
          active(t, 0, c, take_upper, Some(due), clock()),
        ),
        borrower_out,
      ],
    },
  )
}

test sm_t05_floor_applies_passes() {
  take_floored(1_000_000_000)
}

test sm_t05_ignoring_the_floor_fails() fail {
  take_floored(collateral)
}

// ## SM-T06: exactly +1 borrower token of the Offer's cycle (NP-01, NP-02)

test sm_t06_np_02_no_borrower_token_fails() fail {
  take(Transaction { ..take_tx(), mint: assets.zero })
}

test sm_t06_borrower_token_of_another_cycle_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      mint: assets.from_asset(policy, borrower_name(1), 1),
    },
  )
}

test sm_t06_two_borrower_tokens_fail() fail {
  take(
    Transaction {
      ..take_tx(),
      mint: assets.from_asset(policy, borrower_name(0), 2),
    },
  )
}

test sm_t06_np_01_second_state_token_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      mint: take_tx().mint |> assets.add(policy, state_name(), 1),
    },
  )
}

test sm_t06_lender_token_minted_too_fails() fail {
  take(
    Transaction {
      ..take_tx(),
      mint: take_tx().mint |> assets.add(policy, f.lender_name(), 1),
    },
  )
}

test sm_t06_later_cycle_passes() {
  spend(offer_datum(terms(), 3), Take, take_tx_for(terms(), 3))
}

test sm_t06_later_cycle_with_cycle_0_token_fails() fail {
  let tx = take_tx_for(terms(), 3)
  spend(
    offer_datum(terms(), 3),
    Take,
    Transaction { ..tx, mint: assets.from_asset(policy, borrower_name(0), 1) },
  )
}

// ## SM-T07: the Active output

test sm_t07_stake_credential_key_fails() fail {
  take(
    take_tx_out(
      Output {
        ..f.output(loan_address(), f.active_value(), active_datum(terms(), 0)),
        address: Address {
          payment_credential: Script(policy),
          stake_credential: Some(Inline(VerificationKey(borrower_key))),
        },
      },
    ),
  )
}

test sm_t07_stake_credential_other_script_fails() fail {
  take(
    take_tx_out(
      Output {
        ..f.output(loan_address(), f.active_value(), active_datum(terms(), 0)),
        address: Address {
          payment_credential: Script(policy),
          stake_credential: Some(
            Inline(
              Script(
                #"00112233445566778899aabbccddeeff00112233445566778899aabb",
              ),
            ),
          ),
        },
      },
    ),
  )
}

test sm_t07_stake_credential_none_fails() fail {
  take(
    take_tx_out(
      f.output(f.offer_address(), f.active_value(), active_datum(terms(), 0)),
    ),
  )
}

test sm_t07_reserve_taken_fails() fail {
  take_out(active_datum(terms(), 0), collateral + reserve - 1)
}

test sm_t07_terms_changed_fails() fail {
  take_out(
    active(
      LoanTerms { ..terms(), principal_amount: principal_amount + 1 },
      0,
      collateral,
      take_upper,
      Some(due),
      clock(),
    ),
    collateral + reserve,
  )
}

test sm_t07_payouts_changed_fails() fail {
  take_out(
    active(
      LoanTerms { ..terms(), proceeds_to: Some(f.payee()) },
      0,
      collateral,
      take_upper,
      Some(due),
      clock(),
    ),
    collateral + reserve,
  )
}

test sm_t07_cycle_changed_fails() fail {
  take_out(
    active(terms(), 1, collateral, take_upper, Some(due), clock()),
    collateral + reserve,
  )
}

test sm_t07_opened_at_lower_fails() fail {
  take_out(
    active(
      terms(),
      0,
      collateral,
      take_lower,
      Some(take_lower + term_ms),
      clock(),
    ),
    collateral + reserve,
  )
}

test sm_t07_due_wrong_fails() fail {
  take_out(
    active(terms(), 0, collateral, take_upper, Some(due + 1), clock()),
    collateral + reserve,
  )
}

test sm_t07_due_none_for_pay_back_fails() fail {
  take_out(
    active(terms(), 0, collateral, take_upper, None, clock()),
    collateral + reserve,
  )
}

test sm_t07_clock_not_from_settings_fails() fail {
  take_out(
    active(
      terms(),
      0,
      collateral,
      take_upper,
      Some(due),
      LoanClock { ..clock(), grace_ms: 600_000 },
    ),
    collateral + reserve,
  )
}

test sm_t07_np_19_clock_copied_from_current_settings_passes() {
  let s = ProtocolSettings { ..protocol_settings(), grace_ms: 600_000 }
  let tx = take_tx_out(
    f.output(
      loan_address(),
      f.active_value(),
      active(
        terms(),
        0,
        collateral,
        take_upper,
        Some(due),
        LoanClock { ..clock(), grace_ms: 600_000 },
      ),
    ),
  )
  take(
    Transaction {
      ..tx,
      reference_inputs: [settings_input(s), price_input(price())],
    },
  )
}

test sm_t07_renewable_without_due_passes() {
  spend(
    offer_datum(terms_with(Renewable), 0),
    Take,
    take_tx_for(terms_with(Renewable), 0),
  )
}

test sm_t07_renewable_with_due_fails() fail {
  let t = terms_with(Renewable)
  let tx = take_tx_for(t, 0)
  expect [_, borrower_out] = tx.outputs
  spend(
    offer_datum(t, 0),
    Take,
    Transaction {
      ..tx,
      outputs: [
        f.output(
          loan_address(),
          f.active_value(),
          active(t, 0, collateral, take_upper, Some(due), clock()),
        ),
        borrower_out,
      ],
    },
  )
}

test sm_t07_keep_lending_passes() {
  let t = terms_with(KeepLending { until: f.until })
  spend(offer_datum(t, 0), Take, take_tx_for(t, 0))
}

test sm_t07_np_11_foreign_token_fails() fail {
  take(
    take_tx_out(
      f.output(
        loan_address(),
        f.active_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
        active_datum(terms(), 0),
      ),
    ),
  )
}

test sm_t07_principal_left_at_the_position_fails() fail {
  take(
    take_tx_out(
      f.output(
        loan_address(),
        f.active_value()
          |> assets.add(principal.policy_id, principal.asset_name, 1),
        active_datum(terms(), 0),
      ),
    ),
  )
}

test sm_t07_np_12_reference_script_fails() fail {
  take(
    take_tx_out(
      Output {
        ..f.output(loan_address(), f.active_value(), active_datum(terms(), 0)),
        reference_script: Some(stake()),
      },
    ),
  )
}

test sm_t07_second_output_at_the_script_fails() fail {
  let tx = take_tx()
  take(
    Transaction {
      ..tx,
      outputs: [
        f.pay(f.offer_address(), assets.from_lovelace(1_000_000)),
        ..tx.outputs
      ],
    },
  )
}

test sm_t07_datum_hash_fails() fail {
  take(
    take_tx_out(
      Output {
        ..f.output(loan_address(), f.active_value(), active_datum(terms(), 0)),
        datum: transaction.DatumHash(#"00"),
      },
    ),
  )
}

test sm_g07_take_term_within_the_repay_window_fails() fail {
  take_with_settings(
    ProtocolSettings { ..protocol_settings(), repay_window_ms: term_ms },
  )
}

// ## SM-T08: open fee (0 in every preset)

fn fee_settings() -> ProtocolSettings {
  // 1% fixed: ceil(100 tUSDC * 1%) = 1 tUSDC.
  ProtocolSettings { ..protocol_settings(), fee_fixed_ppm: 10_000 }
}

fn take_with_fee(fee_out: List<Output>) -> Bool {
  let tx = take_tx()
  take(
    Transaction {
      ..tx,
      reference_inputs: [settings_input(fee_settings()), price_input(price())],
      outputs: list.concat(tx.outputs, fee_out),
    },
  )
}

fn fee_value(amount: Int) -> Assets {
  assets.from_lovelace(2_000_000)
    |> assets.add(principal.policy_id, principal.asset_name, amount)
}

test sm_t08_fee_paid_tagged_passes() {
  take_with_fee([f.tagged(treasury_address(), fee_value(1_000_000))])
}

test sm_t08_fee_missing_fails() fail {
  take_with_fee([])
}

test sm_t08_fee_short_fails() fail {
  take_with_fee([f.tagged(treasury_address(), fee_value(999_999))])
}

test sm_t08_fee_untagged_fails() fail {
  take_with_fee([f.pay(treasury_address(), fee_value(1_000_000))])
}

test sm_t08_fee_to_another_address_fails() fail {
  take_with_fee([f.tagged(f.payee(), fee_value(1_000_000))])
}

test sm_t08_zero_fee_needs_no_output_passes() {
  take(take_tx())
}

// ## SM-T09: principal and borrower token go anywhere

test sm_t09_principal_to_a_third_address_passes() {
  let tx = take_tx()
  expect [active_out, _] = tx.outputs
  take(
    Transaction {
      ..tx,
      outputs: [
        active_out,
        f.pay(
          key_address(f.third_key),
          assets.from_lovelace(2_000_000)
            |> assets.add(
                principal.policy_id,
                principal.asset_name,
                principal_amount,
              ),
        ),
        f.pay(
          key_address(f.payee_key),
          assets.from_lovelace(2_000_000)
            |> assets.add(policy, borrower_name(0), 1),
        ),
      ],
    },
  )
}

// Passing counterparts of the never-possible items checked at Take.

test np_02_take_mints_the_borrower_token_of_its_cycle_passes() {
  take(take_tx())
}

test np_11_active_with_exactly_state_and_lovelace_passes() {
  take_out(active_datum(terms(), 0), collateral + reserve)
}

test np_18_price_held_with_the_price_nft_passes() {
  take(take_tx())
}
