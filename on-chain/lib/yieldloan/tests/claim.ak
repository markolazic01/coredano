//// oc/claim: ClaimDefault (spec 4.1, UC7), checklist SM-D01 to SM-D04, NP-06,
//// NP-07, NP-11, NP-12, EC-05, EC-11, EC-13 for ClaimDefault.

use aiken/interval
use cardano/assets.{Assets}
use cardano/transaction.{Output, Transaction}
use yieldloan/tests/fixtures.{
  active_datum, active_input, active_value, claim_from, claim_tx, collateral,
  ended_datum, foreign, key_address, lender_key, lender_name, lender_wallet,
  loan_address, payee, policy, principal, range, reserve_value, spend, stake,
  state_name, tagged, terms, terms_with, third_key, wallet_input,
} as f
use yieldloan/types.{
  ClaimDefault, Collateral, Holding, LoanTerms, Nothing, Proceeds, Renewable,
}

fn claim(tx: Transaction) -> Bool {
  spend(active_datum(terms(), 0), ClaimDefault, tx)
}

fn claim_in(lower: Int, upper: Int) -> Bool {
  claim(Transaction { ..claim_tx(), validity_range: range(lower, upper) })
}

fn ended(t: LoanTerms, holds: Holding, value: Assets) -> Output {
  f.output(loan_address(), value, ended_datum(t, 0, holds))
}

/// Claim with the position output replaced, the lender token returned.
fn claim_out(o: Output) -> Bool {
  let tx = claim_tx()
  expect [_, lender_out] = tx.outputs
  claim(Transaction { ..tx, outputs: [o, lender_out] })
}

// ## SM-D01: at or after due + grace, with a due date (NP-06, NP-07, EC-05)

test sm_d01_claim_passes() {
  claim(claim_tx())
}

test sm_d01_ec_05_first_slot_after_grace_passes() {
  claim_in(claim_from, claim_from + 1_000)
}

test sm_d01_ec_05_np_06_one_ms_before_fails() fail {
  claim_in(claim_from - 1, claim_from + 1_000)
}

test sm_d01_ec_05_one_slot_before_fails() fail {
  claim_in(claim_from - 1_000, claim_from)
}

test sm_d01_np_06_inside_the_repay_window_fails() fail {
  claim_in(f.repay_from, f.repay_from + 1_000)
}

test sm_d01_infinite_lower_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      validity_range: interval.before(claim_from + 1_000),
    },
  )
}

test sm_d01_exclusive_lower_bound_normalised_passes() {
  claim(
    Transaction {
      ..claim_tx(),
      validity_range: interval.Interval {
        lower_bound: interval.IntervalBound {
          bound_type: interval.Finite(claim_from - 1),
          is_inclusive: False,
        },
        upper_bound: interval.IntervalBound {
          bound_type: interval.Finite(claim_from + 1_000),
          is_inclusive: False,
        },
      },
    },
  )
}

test sm_d01_np_07_renewable_without_due_fails() fail {
  let t = terms_with(Renewable)
  spend(
    active_datum(t, 0),
    ClaimDefault,
    Transaction {
      ..claim_tx(),
      inputs: [active_input(t, 0), lender_wallet()],
      outputs: [ended(t, Collateral, active_value())],
      validity_range: range(
        claim_from + 100 * f.term_ms,
        claim_from + 100 * f.term_ms + 1_000,
      ),
    },
  )
}

test sm_d01_on_offer_fails() fail {
  spend(f.offer_datum(terms(), 0), ClaimDefault, claim_tx())
}

test sm_d01_on_ended_fails() fail {
  spend(ended_datum(terms(), 0, Collateral), ClaimDefault, claim_tx())
}

// ## SM-D02: proceeds_to = None: the lender side; Ended { Collateral }

test sm_d02_no_lender_token_fails() fail {
  let tx = claim_tx()
  expect [position, _] = tx.inputs
  expect [out, _] = tx.outputs
  claim(
    Transaction {
      ..tx,
      inputs: [
        position,
        wallet_input(1, lender_key, assets.from_lovelace(5_000_000)),
      ],
      outputs: [out],
    },
  )
}

test sm_d02_borrower_token_instead_fails() fail {
  let tx = claim_tx()
  expect [position, _] = tx.inputs
  expect [out, _] = tx.outputs
  claim(
    Transaction {
      ..tx,
      inputs: [position, f.borrower_wallet(0)],
      outputs: [out],
    },
  )
}

test sm_d02_collateral_short_fails() fail {
  claim_out(
    ended(
      terms(),
      Collateral,
      active_value()
        |> assets.add(assets.ada_policy_id, assets.ada_asset_name, -1),
    ),
  )
}

test sm_d02_collateral_taken_out_fails() fail {
  claim_out(ended(terms(), Collateral, reserve_value()))
}

test sm_d02_holds_nothing_fails() fail {
  claim_out(ended(terms(), Nothing, active_value()))
}

test sm_d02_holds_proceeds_fails() fail {
  claim_out(ended(terms(), Proceeds, active_value()))
}

test sm_d02_moved_to_the_enterprise_address_fails() fail {
  claim_out(
    f.output(
      f.offer_address(),
      active_value(),
      ended_datum(terms(), 0, Collateral),
    ),
  )
}

test sm_d02_np_11_foreign_token_fails() fail {
  claim_out(
    ended(
      terms(),
      Collateral,
      active_value() |> assets.add(foreign.policy_id, foreign.asset_name, 1),
    ),
  )
}

test sm_d02_np_12_reference_script_fails() fail {
  claim_out(
    Output {
      ..ended(terms(), Collateral, active_value()),
      reference_script: Some(stake()),
    },
  )
}

/// EC-11: the lender token was transferred mid-loan; its new holder claims.
test sm_d02_ec_11_new_lender_token_holder_passes() {
  let tx = claim_tx()
  expect [position, _] = tx.inputs
  claim(
    Transaction {
      ..tx,
      inputs: [
        position,
        wallet_input(
          7,
          third_key,
          assets.from_lovelace(2_000_000)
            |> assets.add(policy, lender_name(), 1),
        ),
      ],
    },
  )
}

/// EC-11: the old holder, who no longer has the token, cannot.
test sm_d02_ec_11_old_lender_without_token_fails() fail {
  let tx = claim_tx()
  expect [position, _] = tx.inputs
  claim(
    Transaction {
      ..tx,
      inputs: [
        position,
        wallet_input(1, lender_key, assets.from_lovelace(9_000_000)),
      ],
      extra_signatories: [lender_key],
    },
  )
}

// ## SM-D03: proceeds_to = Some(a): anyone; tagged ADA payout; Ended { Nothing }

fn pays_terms() -> LoanTerms {
  LoanTerms { ..terms(), proceeds_to: Some(payee()) }
}

/// A keeper with no token claims for `proceeds_to`.
fn keeper_claim(outputs: List<Output>) -> Bool {
  let t = pays_terms()
  spend(
    active_datum(t, 0),
    ClaimDefault,
    Transaction {
      ..claim_tx(),
      inputs: [
        active_input(t, 0),
        wallet_input(8, third_key, assets.from_lovelace(5_000_000)),
      ],
      outputs,
    },
  )
}

test sm_d03_anyone_claims_to_proceeds_to_passes() {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(payee(), assets.from_lovelace(collateral)),
    ],
  )
}

test sm_d03_untagged_payout_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, reserve_value()),
      f.pay(payee(), assets.from_lovelace(collateral)),
    ],
  )
}

test sm_d03_short_payout_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(payee(), assets.from_lovelace(collateral - 1)),
    ],
  )
}

test sm_d03_payout_to_another_address_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(key_address(third_key), assets.from_lovelace(collateral)),
    ],
  )
}

test sm_d03_foreign_token_in_payout_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(
        payee(),
        assets.from_lovelace(collateral)
          |> assets.add(foreign.policy_id, foreign.asset_name, 1),
      ),
    ],
  )
}

test sm_d03_principal_in_payout_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, reserve_value()),
      tagged(
        payee(),
        assets.from_lovelace(collateral)
          |> assets.add(principal.policy_id, principal.asset_name, 1),
      ),
    ],
  )
}

test sm_d03_collateral_also_kept_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Nothing, active_value()),
      tagged(payee(), assets.from_lovelace(collateral)),
    ],
  )
}

test sm_d03_holds_collateral_with_payout_fails() fail {
  keeper_claim(
    [
      ended(pays_terms(), Collateral, reserve_value()),
      tagged(payee(), assets.from_lovelace(collateral)),
    ],
  )
}

// ## SM-D04: nothing minted or burned; the borrower token stays, inert

test sm_d04_burning_the_borrower_token_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      mint: assets.from_asset(policy, f.borrower_name(0), -1),
    },
  )
}

test sm_d04_minting_a_state_token_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      mint: assets.from_asset(policy, state_name(), 1),
    },
  )
}

test sm_d04_nothing_minted_passes() {
  claim(Transaction { ..claim_tx(), mint: assets.zero })
}

// ## EC-13: Settings paused does not block a claim

test sm_d01_ec_13_claim_ignores_paused_settings_passes() {
  claim(
    Transaction {
      ..claim_tx(),
      reference_inputs: [
        f.settings_input(
          types.ProtocolSettings { ..f.protocol_settings(), paused: True },
        ),
      ],
    },
  )
}

// Passing counterparts of the never-possible items checked at ClaimDefault.

test np_06_claim_at_due_plus_grace_passes() {
  claim_in(claim_from, claim_from + 1)
}

/// A Renewable loan becomes claimable only once notice set its due date.
test np_07_renewable_claim_after_notice_and_grace_passes() {
  let t = terms_with(Renewable)
  let noticed = f.noticed_datum(f.due)
  spend(
    noticed,
    ClaimDefault,
    Transaction {
      ..claim_tx(),
      inputs: [
        f.position_input(f.output(loan_address(), active_value(), noticed)),
        lender_wallet(),
      ],
      outputs: [ended(t, Collateral, active_value())],
    },
  )
}
