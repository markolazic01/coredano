//// oc/create: Create (spec 4.1, UC1), checklist SM-C01 to SM-C05, NP-01,
//// NP-11, NP-12 at Create, EC-13 for Create.

use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/certificate.{DelegateBlockProduction, RegisterAndDelegateCredential}
use cardano/transaction.{DatumHash, Output, OutputReference, Transaction}
use yieldloan/ids
use yieldloan/tests/fixtures.{
  create_tx, create_tx_with, delegate_pool, foreign, id, key_address, lender_key,
  mint_create, offer_address, offer_datum, offer_value, policy, principal,
  protocol_settings, register, reserve, settings_input, settings_input_with,
  settings_nft, stake, state_name, terms,
} as f
use yieldloan/types.{Asset, Ended, LoanTerms, Nothing, ProtocolSettings}

fn value_for(t: LoanTerms) -> Assets {
  assets.from_lovelace(reserve)
    |> assets.add(policy, state_name(), 1)
    |> assets.add(
        t.principal_asset.policy_id,
        t.principal_asset.asset_name,
        t.principal_amount,
      )
}

fn create_terms(t: LoanTerms) -> Bool {
  mint_create(create_tx_with(offer_datum(t, 0), value_for(t)))
}

fn create_with_settings(s: ProtocolSettings) -> Bool {
  mint_create(
    Transaction { ..create_tx(), reference_inputs: [settings_input(s)] },
  )
}

fn with_offer_output(o: Output) -> Transaction {
  let tx = create_tx()
  expect [_, lender_out] = tx.outputs
  Transaction { ..tx, outputs: [o, lender_out] }
}

fn offer_output() -> Output {
  f.output(offer_address(), offer_value(), offer_datum(terms(), 0))
}

// ## SM-C01: exactly +1 state and +1 lender named from the spent seed

test sm_c01_create_passes() {
  mint_create(create_tx())
}

test sm_c01_seed_not_spent_fails() fail {
  let tx = create_tx()
  expect [wallet, _seed] = tx.inputs
  mint_create(Transaction { ..tx, inputs: [wallet] })
}

test sm_c01_names_of_another_seed_fail() fail {
  let other = ids.position_id(OutputReference { ..f.seed, output_index: 1 })
  mint_create(
    Transaction {
      ..create_tx(),
      mint: assets.from_asset(policy, ids.state_name(other), 1)
        |> assets.add(policy, ids.lender_name(other), 1),
    },
  )
}

test sm_c01_np_01_second_state_token_fails() fail {
  mint_create(
    Transaction {
      ..create_tx(),
      mint: assets.from_asset(policy, state_name(), 2)
        |> assets.add(policy, f.lender_name(), 1),
    },
  )
}

test sm_c01_second_lender_token_fails() fail {
  mint_create(
    Transaction {
      ..create_tx(),
      mint: assets.from_asset(policy, state_name(), 1)
        |> assets.add(policy, f.lender_name(), 2),
    },
  )
}

test sm_c01_lender_token_missing_fails() fail {
  mint_create(
    Transaction {
      ..create_tx(),
      mint: assets.from_asset(policy, state_name(), 1),
    },
  )
}

test sm_c01_other_token_of_the_policy_fails() fail {
  mint_create(
    Transaction {
      ..create_tx(),
      mint: create_tx().mint |> assets.add(policy, f.borrower_name(0), 1),
    },
  )
}

// ## SM-C02: one Offer at the enterprise address, exact value, inline datum

test sm_c02_two_outputs_at_the_script_fail() fail {
  let tx = create_tx()
  mint_create(
    Transaction {
      ..tx,
      outputs: [
        offer_output(),
        f.pay(offer_address(), assets.from_lovelace(2_000_000)),
      ],
    },
  )
}

test sm_c02_stake_credential_set_fails() fail {
  mint_create(
    with_offer_output(
      Output {
        ..offer_output(),
        address: Address {
          payment_credential: Script(policy),
          stake_credential: Some(Inline(Script(stake()))),
        },
      },
    ),
  )
}

test sm_c02_datum_hash_fails() fail {
  mint_create(
    with_offer_output(Output { ..offer_output(), datum: DatumHash(#"00") }),
  )
}

test sm_c02_cycle_not_zero_fails() fail {
  mint_create(create_tx_with(offer_datum(terms(), 1), offer_value()))
}

test sm_c02_principal_short_fails() fail {
  mint_create(
    create_tx_with(
      offer_datum(terms(), 0),
      offer_value()
        |> assets.add(principal.policy_id, principal.asset_name, -1),
    ),
  )
}

test sm_c02_principal_over_fails() fail {
  mint_create(
    create_tx_with(
      offer_datum(terms(), 0),
      offer_value()
        |> assets.add(principal.policy_id, principal.asset_name, 1),
    ),
  )
}

test sm_c02_np_11_foreign_token_fails() fail {
  mint_create(
    create_tx_with(
      offer_datum(terms(), 0),
      offer_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
    ),
  )
}

test sm_c02_np_12_reference_script_fails() fail {
  mint_create(
    with_offer_output(
      Output { ..offer_output(), reference_script: Some(stake()) },
    ),
  )
}

test sm_c02_output_not_an_offer_fails() fail {
  mint_create(
    create_tx_with(
      Ended { terms: terms(), cycle: 0, holds: Nothing },
      offer_value(),
    ),
  )
}

test sm_c02_output_active_fails() fail {
  mint_create(create_tx_with(f.active_datum(terms(), 0), offer_value()))
}

test sm_c02_no_output_fails() fail {
  let tx = create_tx()
  expect [_, lender_out] = tx.outputs
  mint_create(Transaction { ..tx, outputs: [lender_out] })
}

// ## SM-C03: terms inside the Settings bounds, payouts payable

test sm_c03_principal_of_another_asset_fails() fail {
  create_terms(
    LoanTerms {
      ..terms(),
      principal_asset: Asset { ..principal, asset_name: "other" },
    },
  )
}

test sm_c03_principal_at_min_passes() {
  create_terms(
    LoanTerms { ..terms(), principal_amount: protocol_settings().min_principal },
  )
}

test sm_c03_principal_below_min_fails() fail {
  create_terms(
    LoanTerms {
      ..terms(),
      principal_amount: protocol_settings().min_principal - 1,
    },
  )
}

test sm_c03_ratio_at_min_passes() {
  create_terms(
    LoanTerms { ..terms(), ratio_bps: protocol_settings().min_ratio_bps },
  )
}

test sm_c03_ratio_below_min_fails() fail {
  create_terms(
    LoanTerms { ..terms(), ratio_bps: protocol_settings().min_ratio_bps - 1 },
  )
}

test sm_c03_ratio_at_max_passes() {
  create_terms(
    LoanTerms { ..terms(), ratio_bps: protocol_settings().max_ratio_bps },
  )
}

test sm_c03_ratio_above_max_fails() fail {
  create_terms(
    LoanTerms { ..terms(), ratio_bps: protocol_settings().max_ratio_bps + 1 },
  )
}

test sm_c03_term_at_min_passes() {
  create_terms(
    LoanTerms { ..terms(), term_ms: protocol_settings().min_duration_ms },
  )
}

test sm_c03_term_below_min_fails() fail {
  create_terms(
    LoanTerms { ..terms(), term_ms: protocol_settings().min_duration_ms - 1 },
  )
}

test sm_c03_term_at_max_passes() {
  create_terms(
    LoanTerms { ..terms(), term_ms: protocol_settings().max_duration_ms },
  )
}

test sm_c03_term_above_max_fails() fail {
  create_terms(
    LoanTerms { ..terms(), term_ms: protocol_settings().max_duration_ms + 1 },
  )
}

test sm_c03_min_collateral_one_passes() {
  create_terms(LoanTerms { ..terms(), min_collateral_lovelace: 1 })
}

test sm_c03_min_collateral_zero_fails() fail {
  create_terms(LoanTerms { ..terms(), min_collateral_lovelace: 0 })
}

test sm_c03_payout_addresses_pass() {
  create_terms(
    LoanTerms {
      ..terms(),
      rewards_to: Some(f.payee()),
      proceeds_to: Some(key_address(lender_key)),
    },
  )
}

test sm_c03_rewards_to_unpayable_fails() fail {
  create_terms(
    LoanTerms {
      ..terms(),
      rewards_to: Some(
        Address {
          payment_credential: VerificationKey(#"01"),
          stake_credential: None,
        },
      ),
    },
  )
}

test sm_c03_rewards_to_loan_script_fails() fail {
  create_terms(LoanTerms { ..terms(), rewards_to: Some(offer_address()) })
}

test sm_c03_proceeds_to_unpayable_fails() fail {
  create_terms(
    LoanTerms {
      ..terms(),
      proceeds_to: Some(
        Address { payment_credential: Script(#"02"), stake_credential: None },
      ),
    },
  )
}

test sm_c03_proceeds_to_loan_script_fails() fail {
  create_terms(LoanTerms { ..terms(), proceeds_to: Some(f.loan_address()) })
}

// ## SM-C04: authentic Settings, not paused (EC-13 for Create)

test sm_c04_no_settings_fails() fail {
  mint_create(Transaction { ..create_tx(), reference_inputs: [] })
}

test sm_c04_fake_settings_fails() fail {
  mint_create(
    Transaction {
      ..create_tx(),
      reference_inputs: [
        settings_input_with(
          protocol_settings(),
          Asset { ..settings_nft, asset_name: "fake" },
        ),
      ],
    },
  )
}

test sm_c04_ec_13_paused_fails() fail {
  create_with_settings(ProtocolSettings { ..protocol_settings(), paused: True })
}

test sm_c04_unpaused_passes() {
  create_with_settings(ProtocolSettings { ..protocol_settings(), version: 2 })
}

// ## SM-C05: registers this position's stake script

test sm_c05_no_registration_fails() fail {
  mint_create(
    Transaction { ..create_tx(), certificates: [delegate_pool(stake())] },
  )
}

test sm_c05_registration_of_another_script_fails() fail {
  let other = ids.stake_hash(f.template, policy, #"00")
  mint_create(
    Transaction {
      ..create_tx(),
      certificates: [register(other), delegate_pool(stake())],
    },
  )
}

test sm_c05_registration_under_another_template_fails() fail {
  let other = ids.stake_hash(
    types.StakeTemplate { ..f.template, middle: #"bbbc" },
    policy,
    id(),
  )
  mint_create(Transaction { ..create_tx(), certificates: [register(other)] })
}

test sm_c05_register_and_delegate_in_one_cert_passes() {
  mint_create(
    Transaction {
      ..create_tx(),
      certificates: [
        RegisterAndDelegateCredential {
          credential: Script(stake()),
          delegate: DelegateBlockProduction { stake_pool: f.pool_id },
          deposit: 2_000_000,
        },
      ],
    },
  )
}

test sm_c05_registration_alone_passes() {
  mint_create(Transaction { ..create_tx(), certificates: [register(stake())] })
}

// Positive Create variants for each end of term (UC1 presets).

test sm_c02_keep_lending_offer_passes() {
  create_terms(f.terms_with(types.KeepLending { until: f.until }))
}

test sm_c02_renewable_offer_passes() {
  create_terms(f.terms_with(types.Renewable))
}

test sm_c02_any_reserve_passes() {
  mint_create(
    create_tx_with(
      offer_datum(terms(), 0),
      offer_value()
        |> assets.add(assets.ada_policy_id, assets.ada_asset_name, 7),
    ),
  )
}

// Passing counterparts of the never-possible items checked at Create.

test np_01_create_mints_one_state_token_passes() {
  mint_create(create_tx())
}

test np_12_offer_without_reference_script_passes() {
  mint_create(with_offer_output(offer_output()))
}

// ## SM-C06: the reserve floor (external review 2, item 1)
//
// The Offer's ADA is the reserve every later output of the position keeps
// (Repay leaves exactly that much in the repost or the Ended output). The
// Ended output sits at the staked address and may carry both payout addresses,
// so an Offer that only meets its own ledger minimum could be taken but never
// repaid. Create requires at least `min_reserve` lovelace, which covers the
// largest Ended output, and bounds KeepLending's `until` so the datum stays
// within that size.

fn offer_holding(lovelace: Int) -> Transaction {
  create_tx_with(
    offer_datum(terms(), 0),
    assets.from_lovelace(lovelace)
      |> assets.add(policy, state_name(), 1)
      |> assets.add(
          principal.policy_id,
          principal.asset_name,
          f.principal_amount,
        ),
  )
}

fn keep_until(until: Int) -> Bool {
  create_terms(f.terms_with(types.KeepLending { until }))
}

test sm_c06_reserve_at_the_floor_passes() {
  mint_create(offer_holding(3_000_000))
}

test sm_c06_reserve_one_below_the_floor_fails() fail {
  mint_create(offer_holding(2_999_999))
}

test sm_c06_review2_reserve_between_offer_and_ended_minimum_fails() fail {
  // The review's fixture: the Offer needs 1,732,620 and the Ended output
  // 1,827,440; an Offer holding 1,800,000 could be taken, never repaid.
  mint_create(offer_holding(1_800_000))
}

test sm_c06_keep_lending_until_at_the_bound_passes() {
  keep_until(9_223_372_036_854_775_807)
}

test sm_c06_keep_lending_until_above_the_bound_fails() fail {
  keep_until(9_223_372_036_854_775_808)
}
