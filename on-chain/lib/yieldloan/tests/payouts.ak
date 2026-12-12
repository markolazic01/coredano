//// oc/payouts: SetPayouts (spec 4.1, UC3, UC9), checklist SM-P01 to SM-P03,
//// NP-08, NP-11, NP-12, EC-11, EC-13 for SetPayouts.

use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{Output, Transaction}
use yieldloan/tests/fixtures.{
  active_datum, active_value, borrower_wallet, ended_datum, foreign,
  lender_wallet, loan_address, offer_address, offer_datum, offer_value, payee,
  payouts_tx, policy, position_input, proceeds_value, spend, stake, terms,
  third_key, wallet_input,
} as f
use yieldloan/types.{
  Active, Collateral, Ended, LoanTerms, Offer, PositionDatum, Proceeds,
  Renewable, SetPayouts,
}

fn paid(t: LoanTerms) -> LoanTerms {
  LoanTerms { ..t, rewards_to: Some(payee()), proceeds_to: Some(payee()) }
}

/// A validity range that ends exactly when the repay window opens (SM-P04).
fn before_window(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    validity_range: f.range(f.repay_from - 60_000, f.repay_from),
  }
}

fn set_offer(after: PositionDatum) -> Bool {
  spend(
    offer_datum(terms(), 0),
    SetPayouts,
    payouts_tx(offer_address(), offer_value(), offer_datum(terms(), 0), after),
  )
}

fn set_offer_tx(tx: Transaction) -> Bool {
  spend(offer_datum(terms(), 0), SetPayouts, tx)
}

fn valid_offer_tx() -> Transaction {
  payouts_tx(
    offer_address(),
    offer_value(),
    offer_datum(terms(), 0),
    offer_datum(paid(terms()), 0),
  )
}

fn offer_out(o: Output) -> Bool {
  set_offer_tx(Transaction { ..valid_offer_tx(), outputs: [o] })
}

// ## SM-P01: the lender token is present

test sm_p01_lender_sets_payouts_on_offer_passes() {
  set_offer(offer_datum(paid(terms()), 0))
}

test sm_p01_no_lender_token_fails() fail {
  set_offer_tx(
    Transaction {
      ..valid_offer_tx(),
      inputs: [
        position_input(
          f.output(offer_address(), offer_value(), offer_datum(terms(), 0)),
        ),
        wallet_input(5, third_key, assets.from_lovelace(5_000_000)),
      ],
    },
  )
}

test sm_p01_borrower_token_only_fails() fail {
  let t = terms()
  spend(
    active_datum(t, 0),
    SetPayouts,
    Transaction {
      ..before_window(
        payouts_tx(
          loan_address(),
          active_value(),
          active_datum(t, 0),
          active_datum(paid(t), 0),
        ),
      ),
      inputs: [
        position_input(
          f.output(loan_address(), active_value(), active_datum(t, 0)),
        ),
        borrower_wallet(0),
      ],
    },
  )
}

test sm_p01_ec_11_new_lender_token_holder_passes() {
  set_offer_tx(
    Transaction {
      ..valid_offer_tx(),
      inputs: [
        position_input(
          f.output(offer_address(), offer_value(), offer_datum(terms(), 0)),
        ),
        wallet_input(
          6,
          third_key,
          assets.from_lovelace(2_000_000)
            |> assets.add(policy, f.lender_name(), 1),
        ),
      ],
    },
  )
}

test sm_p01_minting_beside_set_payouts_fails() fail {
  set_offer_tx(
    Transaction {
      ..valid_offer_tx(),
      mint: assets.from_asset(policy, f.borrower_name(0), 1),
    },
  )
}

// ## SM-P02: Offer, Active or Ended; only the two payout fields change (NP-08)

test sm_p02_active_passes() {
  let t = terms()
  spend(
    active_datum(t, 0),
    SetPayouts,
    before_window(
      payouts_tx(
        loan_address(),
        active_value(),
        active_datum(t, 0),
        active_datum(paid(t), 0),
      ),
    ),
  )
}

test sm_p02_ended_passes() {
  let t = terms()
  spend(
    ended_datum(t, 0, Proceeds),
    SetPayouts,
    payouts_tx(
      loan_address(),
      proceeds_value(),
      ended_datum(t, 0, Proceeds),
      ended_datum(paid(t), 0, Proceeds),
    ),
  )
}

test sm_p02_back_to_none_passes() {
  let before = offer_datum(paid(terms()), 0)
  spend(
    before,
    SetPayouts,
    payouts_tx(offer_address(), offer_value(), before, offer_datum(terms(), 0)),
  )
}

test sm_p02_unchanged_passes() {
  set_offer(offer_datum(terms(), 0))
}

test sm_p02_np_08_principal_amount_changed_fails() fail {
  set_offer(
    offer_datum(LoanTerms { ..paid(terms()), principal_amount: 1_000_000 }, 0),
  )
}

test sm_p02_np_08_ratio_changed_fails() fail {
  set_offer(offer_datum(LoanTerms { ..paid(terms()), ratio_bps: 25_000 }, 0))
}

test sm_p02_np_08_term_changed_fails() fail {
  set_offer(offer_datum(LoanTerms { ..paid(terms()), term_ms: 120_000 }, 0))
}

test sm_p02_np_08_end_changed_fails() fail {
  set_offer(offer_datum(LoanTerms { ..paid(terms()), end: types.Renewable }, 0))
}

test sm_p02_np_08_floor_changed_fails() fail {
  set_offer(
    offer_datum(LoanTerms { ..paid(terms()), min_collateral_lovelace: 1 }, 0),
  )
}

test sm_p02_np_08_cycle_changed_fails() fail {
  set_offer(offer_datum(paid(terms()), 1))
}

test sm_p02_np_08_expires_at_changed_fails() fail {
  set_offer(
    Offer { terms: paid(terms()), cycle: 0, expires_at: f.expires_at + 1 },
  )
}

test sm_p02_np_08_constructor_changed_fails() fail {
  set_offer(Ended { terms: paid(terms()), cycle: 0, holds: Proceeds })
}

test sm_p02_np_08_collateral_changed_fails() fail {
  let t = terms()
  spend(
    active_datum(t, 0),
    SetPayouts,
    before_window(
      payouts_tx(
        loan_address(),
        active_value(),
        active_datum(t, 0),
        Active {
          terms: paid(t),
          cycle: 0,
          collateral_lovelace: 1,
          opened_at: f.take_upper,
          due: Some(f.due),
          clock: f.clock(),
        },
      ),
    ),
  )
}

test sm_p02_np_08_due_changed_fails() fail {
  let t = terms()
  spend(
    active_datum(t, 0),
    SetPayouts,
    before_window(
      payouts_tx(
        loan_address(),
        active_value(),
        active_datum(t, 0),
        Active {
          terms: paid(t),
          cycle: 0,
          collateral_lovelace: f.collateral,
          opened_at: f.take_upper,
          due: Some(f.due + 1),
          clock: f.clock(),
        },
      ),
    ),
  )
}

test sm_p02_np_08_holds_changed_fails() fail {
  let t = terms()
  spend(
    ended_datum(t, 0, Proceeds),
    SetPayouts,
    payouts_tx(
      loan_address(),
      proceeds_value(),
      ended_datum(t, 0, Proceeds),
      ended_datum(paid(t), 0, Collateral),
    ),
  )
}

test sm_p02_value_changed_fails() fail {
  offer_out(
    f.output(
      offer_address(),
      offer_value()
        |> assets.add(f.principal.policy_id, f.principal.asset_name, -1),
      offer_datum(paid(terms()), 0),
    ),
  )
}

test sm_p02_np_11_foreign_token_fails() fail {
  offer_out(
    f.output(
      offer_address(),
      offer_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
      offer_datum(paid(terms()), 0),
    ),
  )
}

test sm_p02_address_changed_fails() fail {
  offer_out(
    f.output(loan_address(), offer_value(), offer_datum(paid(terms()), 0)),
  )
}

test sm_p02_np_12_reference_script_fails() fail {
  offer_out(
    Output {
      ..f.output(offer_address(), offer_value(), offer_datum(paid(terms()), 0)),
      reference_script: Some(stake()),
    },
  )
}

test sm_p02_datum_hash_fails() fail {
  offer_out(
    Output {
      ..f.output(offer_address(), offer_value(), offer_datum(paid(terms()), 0)),
      datum: transaction.DatumHash(#"00"),
    },
  )
}

// ## SM-P03: each new Some(a) is payable and not the loan script

test sm_p03_unpayable_rewards_to_fails() fail {
  set_offer(
    offer_datum(
      LoanTerms {
        ..terms(),
        rewards_to: Some(
          Address {
            payment_credential: VerificationKey(#"0102"),
            stake_credential: None,
          },
        ),
      },
      0,
    ),
  )
}

test sm_p03_loan_script_proceeds_to_fails() fail {
  set_offer(
    offer_datum(
      LoanTerms {
        ..terms(),
        proceeds_to: Some(
          Address { payment_credential: Script(policy), stake_credential: None },
        ),
      },
      0,
    ),
  )
}

test sm_p03_payable_addresses_pass() {
  set_offer(
    offer_datum(
      LoanTerms {
        ..terms(),
        rewards_to: Some(f.key_address(third_key)),
        proceeds_to: Some(payee()),
      },
      0,
    ),
  )
}

// ## EC-13

test sm_p01_ec_13_set_payouts_ignores_paused_settings_passes() {
  set_offer_tx(
    Transaction {
      ..valid_offer_tx(),
      reference_inputs: [
        f.settings_input(
          types.ProtocolSettings { ..f.protocol_settings(), paused: True },
        ),
      ],
    },
  )
}

test sm_p01_lender_wallet_fixture_holds_the_lender_token() {
  assets.quantity_of(lender_wallet().output.value, policy, f.lender_name()) == 1
}

// ## SM-P04 (SEC-01): on a dated Active loan, only before the repay window

fn set_active_in(
  before: PositionDatum,
  after: PositionDatum,
  lower: Int,
  upper: Int,
) -> Bool {
  spend(
    before,
    SetPayouts,
    Transaction {
      ..payouts_tx(loan_address(), active_value(), before, after),
      validity_range: f.range(lower, upper),
    },
  )
}

test sm_p04_upper_at_window_open_passes() {
  let t = terms()
  set_active_in(
    active_datum(t, 0),
    active_datum(paid(t), 0),
    f.repay_from - 1_000,
    f.repay_from,
  )
}

test sm_p04_upper_one_ms_into_the_window_fails() fail {
  let t = terms()
  set_active_in(
    active_datum(t, 0),
    active_datum(paid(t), 0),
    f.repay_from - 1_000,
    f.repay_from + 1,
  )
}

test sm_p04_noticed_renewable_in_window_fails() fail {
  let t = f.terms_with(Renewable)
  let after = Active {
    terms: paid(t),
    cycle: 0,
    collateral_lovelace: f.collateral,
    opened_at: f.take_upper,
    due: Some(f.due),
    clock: f.clock(),
  }
  set_active_in(
    f.noticed_datum(f.due),
    after,
    f.repay_from,
    f.repay_from + 1_000,
  )
}

test sm_p04_renewable_without_notice_needs_no_range_passes() {
  let t = f.terms_with(Renewable)
  spend(
    active_datum(t, 0),
    SetPayouts,
    payouts_tx(
      loan_address(),
      active_value(),
      active_datum(t, 0),
      active_datum(paid(t), 0),
    ),
  )
}

test sm_p04_ended_needs_no_range_passes() {
  sm_p02_ended_passes()
}
