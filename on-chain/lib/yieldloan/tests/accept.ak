//// Accept offer. Spec: Transactions 3, Time and Fee.

use aiken/interval
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, Transaction}
use yieldloan/offer
use yieldloan/position
use yieldloan/tests/fixtures.{
  accept_tx, active_datum, attacker_key, fee, loan_output, nft, offer_input,
  offer_ref, opened_at, policy, protocol_settings, range, reserve,
  settings_input, settings_input_with, settings_nft, terms, treasury_output,
} as f
use yieldloan/types.{
  Active, Asset, LoanTerms, Offer, PositionDatum, ProtocolSettings,
}

fn accept_with(datum: PositionDatum, max_fee: Int, tx: Transaction) -> Bool {
  offer.accept(
    settings_nft,
    datum,
    max_fee,
    position.spent(offer_ref, tx.inputs),
    tx,
  )
}

fn accept(tx: Transaction) -> Bool {
  accept_with(Offer { terms: terms(), expires_at: f.expires_at }, fee(), tx)
}

/// The accept transaction with its loan output replaced.
fn with_loan(o: Output) -> Transaction {
  Transaction { ..accept_tx(), outputs: [o, treasury_output(fee())] }
}

fn with_active(datum: PositionDatum) -> Transaction {
  with_loan(Output { ..loan_output(), datum: InlineDatum(datum) })
}

/// An Active datum with the fixture terms and the given loan fields.
fn active(
  borrower_address: Address,
  reserve_lovelace: Int,
  repay_from: Int,
  default_from: Int,
) -> PositionDatum {
  Active {
    terms: terms(),
    borrower_address,
    reserve_lovelace,
    repay_from,
    default_from,
  }
}

fn with_settings(s: ProtocolSettings) -> Transaction {
  Transaction { ..accept_tx(), reference_inputs: [settings_input(s)] }
}

test accept_offer_succeeds() {
  accept(accept_tx())
}

test accept_offer_with_a_zero_fee_and_no_treasury_output_succeeds() {
  let tx = with_settings(
    ProtocolSettings {
      ..protocol_settings(),
      fee_fixed_ppm: 0,
      fee_per_year_ppm: 0,
    },
  )
  accept_with(
    Offer { terms: terms(), expires_at: f.expires_at },
    0,
    Transaction { ..tx, outputs: [loan_output()] },
  )
}

test accept_offer_staked_to_a_script_credential_succeeds() {
  let t = LoanTerms {
    ..terms(),
    lender_stake: Script(
      #"9009900990099009900990099009900990099009900990099009900a",
    ),
  }
  let o = loan_output()
  accept_with(
    Offer { terms: t, expires_at: f.expires_at },
    fee(),
    with_loan(
      Output {
        ..o,
        address: f.loan_address(t),
        datum: InlineDatum(active_datum(t)),
      },
    ),
  )
}

// The stake credential: the heart of the protocol.

test accept_offer_hijacking_the_stake_credential_fails() fail {
  with_loan(
    Output {
      ..loan_output(),
      address: Address {
        payment_credential: Script(policy),
        stake_credential: Some(Inline(VerificationKey(attacker_key))),
      },
    },
  )
    |> accept
}

test accept_offer_with_no_stake_credential_fails() fail {
  with_loan(Output { ..loan_output(), address: f.script_address() })
    |> accept
}

test accept_offer_staked_to_the_lender_as_a_script_hash_fails() fail {
  with_loan(
    Output {
      ..loan_output(),
      address: Address {
        payment_credential: Script(policy),
        stake_credential: Some(Inline(Script(f.lender_stake_key))),
      },
    },
  )
    |> accept
}

test accept_offer_sending_the_collateral_elsewhere_fails() fail {
  with_loan(Output { ..loan_output(), address: f.key_address(attacker_key) })
    |> accept
}

// The loan output's value.

test accept_offer_with_less_collateral_fails() fail {
  let o = loan_output()
  with_loan(Output { ..o, value: assets.add(o.value, "", "", -1) })
    |> accept
}

test accept_offer_keeping_part_of_the_reserve_fails() fail {
  let o = loan_output()
  with_loan(Output { ..o, value: assets.add(o.value, "", "", -reserve) })
    |> accept
}

test accept_offer_with_a_foreign_token_in_the_loan_fails() fail {
  let o = loan_output()
  with_loan(Output { ..o, value: assets.add(o.value, #"d057", "dust", 1) })
    |> accept
}

test accept_offer_moving_a_wrong_nft_to_the_loan_fails() fail {
  let o = loan_output()
  with_loan(
    Output {
      ..o,
      value: assets.from_lovelace(terms().collateral_lovelace + reserve)
        |> assets.merge(nft("wrong")),
    },
  )
    |> accept
}

test accept_offer_with_a_reference_script_fails() fail {
  with_loan(Output { ..loan_output(), reference_script: Some(policy) })
    |> accept
}

test accept_offer_with_two_outputs_at_the_script_fails() fail {
  accept(
    Transaction {
      ..accept_tx(),
      outputs: [loan_output(), loan_output(), treasury_output(fee())],
    },
  )
}

// The Active datum.

test accept_offer_lowering_repay_amount_fails() fail {
  with_active(active_datum(LoanTerms { ..terms(), repay_amount: 100_000_000 }))
    |> accept
}

test accept_offer_changing_lender_address_fails() fail {
  with_active(
    active_datum(
      LoanTerms { ..terms(), lender_address: f.key_address(attacker_key) },
    ),
  )
    |> accept
}

test accept_offer_with_a_later_default_from_fails() fail {
  with_active(
    active(f.borrower_address(), reserve, f.repay_from(), f.default_from() + 1),
  )
    |> accept
}

test accept_offer_with_a_later_repay_from_fails() fail {
  with_active(
    active(f.borrower_address(), reserve, f.repay_from() + 1, f.default_from()),
  )
    |> accept
}

test accept_offer_with_a_wrong_reserve_fails() fail {
  with_active(active(f.borrower_address(), 0, f.repay_from(), f.default_from()))
    |> accept
}

test accept_offer_with_an_unpayable_borrower_address_fails() fail {
  with_active(
    active(
      Address {
        payment_credential: VerificationKey(#"01"),
        stake_credential: None,
      },
      reserve,
      f.repay_from(),
      f.default_from(),
    ),
  )
    |> accept
}

// The repaid collateral would go to the script with no position NFT: locked forever.
test accept_offer_with_the_borrower_at_the_script_fails() fail {
  with_active(
    active(
      Address { payment_credential: Script(policy), stake_credential: None },
      reserve,
      f.repay_from(),
      f.default_from(),
    ),
  )
    |> accept
}

test accept_offer_with_the_borrower_at_the_script_with_a_stake_part_fails() fail {
  with_active(
    active(
      Address {
        payment_credential: Script(policy),
        stake_credential: Some(Inline(VerificationKey(attacker_key))),
      },
      reserve,
      f.repay_from(),
      f.default_from(),
    ),
  )
    |> accept
}

test accept_offer_with_an_offer_datum_on_the_loan_fails() fail {
  with_active(Offer { terms: terms(), expires_at: f.expires_at })
    |> accept
}

// Fee.

test accept_offer_with_max_fee_below_the_fee_fails() fail {
  accept_with(
    Offer { terms: terms(), expires_at: f.expires_at },
    fee() - 1,
    accept_tx(),
  )
}

test accept_offer_underpaying_the_treasury_fails() fail {
  accept(
    Transaction {
      ..accept_tx(),
      outputs: [loan_output(), treasury_output(fee() - 1)],
    },
  )
}

test accept_offer_paying_the_fee_elsewhere_fails() fail {
  accept(
    Transaction {
      ..accept_tx(),
      outputs: [
        loan_output(),
        Output {
          ..treasury_output(fee()),
          address: f.key_address(attacker_key),
        },
      ],
    },
  )
}

// Validity range.

test accept_offer_at_expires_at_succeeds() {
  let maturity = f.expires_at + terms().duration_ms
  let s = protocol_settings()
  let tx = with_active(
    active(
      f.borrower_address(),
      reserve,
      maturity - s.repay_window_ms,
      maturity + s.grace_ms,
    ),
  )
  accept(
    Transaction {
      ..tx,
      validity_range: range(f.expires_at - 1000, f.expires_at),
    },
  )
}

// Time: the loan opens before its repay window, and the window is not empty.

/// Accept under Settings `s`, with the Active datum computed from `s`.
fn accept_under(s: ProtocolSettings) -> Bool {
  let maturity = opened_at + terms().duration_ms
  let tx = with_active(
    active(
      f.borrower_address(),
      reserve,
      maturity - s.repay_window_ms,
      maturity + s.grace_ms,
    ),
  )
  accept(Transaction { ..tx, reference_inputs: [settings_input(s)] })
}

test accept_offer_with_the_widest_repay_window_succeeds() {
  accept_under(
    ProtocolSettings {
      ..protocol_settings(),
      repay_window_ms: terms().duration_ms - 1,
    },
  )
}

test accept_offer_born_in_its_repay_window_fails() fail {
  accept_under(
    ProtocolSettings {
      ..protocol_settings(),
      repay_window_ms: terms().duration_ms,
    },
  )
}

test accept_offer_born_claimable_fails() fail {
  accept_under(
    ProtocolSettings { ..protocol_settings(), grace_ms: -terms().duration_ms },
  )
}

test accept_offer_with_an_empty_repay_window_fails() fail {
  accept_under(
    ProtocolSettings { ..protocol_settings(), repay_window_ms: 0, grace_ms: 0 },
  )
}

test accept_offer_with_no_grace_succeeds() {
  accept_under(ProtocolSettings { ..protocol_settings(), grace_ms: 0 })
}

test accept_offer_after_expires_at_fails() fail {
  accept(
    Transaction {
      ..accept_tx(),
      validity_range: range(f.expires_at - 1000, f.expires_at + 1),
    },
  )
}

test accept_offer_with_a_range_wider_than_max_validity_fails() fail {
  accept(
    Transaction {
      ..accept_tx(),
      validity_range: range(opened_at - 600_001, opened_at),
    },
  )
}

test accept_offer_with_no_upper_bound_fails() fail {
  accept(
    Transaction { ..accept_tx(), validity_range: interval.after(opened_at) },
  )
}

test accept_offer_with_no_lower_bound_fails() fail {
  accept(
    Transaction { ..accept_tx(), validity_range: interval.before(opened_at) },
  )
}

// Settings.

test accept_offer_when_paused_fails() fail {
  accept(
    with_settings(ProtocolSettings { ..protocol_settings(), paused: True }),
  )
}

test accept_offer_without_settings_fails() fail {
  accept(Transaction { ..accept_tx(), reference_inputs: [] })
}

test accept_offer_with_settings_spent_instead_of_referenced_fails() fail {
  let tx = accept_tx()
  accept(
    Transaction {
      ..tx,
      inputs: [settings_input(protocol_settings()), ..tx.inputs],
      reference_inputs: [],
    },
  )
}

test accept_offer_with_spoofed_settings_fails() fail {
  accept(
    Transaction {
      ..accept_tx(),
      reference_inputs: [
        settings_input_with(
          ProtocolSettings { ..protocol_settings(), fee_fixed_ppm: 0 },
          Asset { ..settings_nft, asset_name: "fake" },
        ),
      ],
    },
  )
}

// Shape of the transaction.

test accept_two_offers_in_one_transaction_fails() fail {
  let tx = accept_tx()
  accept(
    Transaction {
      ..tx,
      inputs: [
        offer_input(),
        f.offer_input_named(f.loan_ref, "other"),
        ..tx.inputs
      ],
    },
  )
}

test accept_offer_that_mints_under_the_policy_fails() fail {
  accept(Transaction { ..accept_tx(), mint: nft("extra") })
}

test accept_an_active_loan_fails() fail {
  accept_with(active_datum(terms()), fee(), accept_tx())
}

test accept_offer_ignores_where_the_principal_goes() {
  // Spec: the validator does not check where the principal goes.
  accept(
    Transaction {
      ..accept_tx(),
      outputs: [
        loan_output(),
        treasury_output(fee()),
        Output {
          ..treasury_output(100_000_000 - fee()),
          address: f.key_address(attacker_key),
        },
      ],
    },
  )
}
