//// Property tests for the invariants in `spec/yieldloan.md`. `just check`
//// runs them with a fixed seed, so every run explores the same inputs.

use aiken/fuzz
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use yieldloan/loan
use yieldloan/offer
use yieldloan/position.{position_name}
use yieldloan/settings.{year_ms}
use yieldloan/tests/fixtures.{
  accept_tx, active_datum, cancel_tx, claim_tx, default_from, lender_payout,
  loan_output, loan_ref, name, offer_ref, policy, protocol_settings, range,
  repay_from, repay_tx, reserve, settings_input, settings_nft, terms,
  treasury_output,
} as f
use yieldloan/time
use yieldloan/types.{Active, LoanTerms, Offer, PositionDatum, ProtocolSettings}

fn accept(tx: Transaction) -> Bool {
  offer.accept(
    settings_nft,
    Offer { terms: terms(), expires_at: f.expires_at },
    f.fee(),
    position.spent(offer_ref, tx.inputs),
    tx,
  )
}

fn cancel(tx: Transaction) -> Bool {
  offer.cancel(
    Offer { terms: terms(), expires_at: f.expires_at },
    position.spent(offer_ref, tx.inputs),
    tx,
  )
}

fn repay(tx: Transaction) -> Bool {
  loan.repay(active_datum(terms()), position.spent(loan_ref, tx.inputs), tx)
}

fn claim(tx: Transaction) -> Bool {
  loan.claim_default(
    active_datum(terms()),
    position.spent(loan_ref, tx.inputs),
    tx,
  )
}

fn with_loan(o: Output) -> Transaction {
  Transaction { ..accept_tx(), outputs: [o, treasury_output(f.fee())] }
}

// Invariant 1: position names are unique per seed.

test prop_position_names_differ_per_seed(
  (a, b) via fuzz.both(fuzz.int_between(0, 1000), fuzz.int_between(0, 1000)),
) {
  let seed = fn(i) { OutputReference { ..f.seed, output_index: i } }
  a == b == ( position_name(seed(a)) == position_name(seed(b)) )
}

// Invariant 1: a mint of any quantity but one fails.

test prop_create_offer_mints_exactly_one(q via fuzz.int_between(-5, 5)) fail {
  expect q != 1
  offer.create(
    settings_nft,
    f.seed,
    policy,
    Transaction { ..f.create_tx(), mint: assets.from_asset(policy, name(), q) },
  )
}

// Invariant 2: the lender cannot claim before `default_from`.

test prop_claim_before_default_from_fails(
  early via fuzz.int_between(1, 10_000_000),
) fail {
  let start = default_from() - early
  claim(
    Transaction { ..claim_tx(), validity_range: range(start, start + 1000) },
  )
}

test prop_claim_from_default_from_succeeds(
  late via fuzz.int_between(0, 10_000_000),
) {
  let start = default_from() + late
  claim(
    Transaction { ..claim_tx(), validity_range: range(start, start + 1000) },
  )
}

// Invariant 3: the borrower cannot take the collateral without paying
// `repay_amount`.

test prop_repay_short_of_repay_amount_fails(
  short via fuzz.int_between(1, 105_000_000),
) fail {
  repay(
    Transaction {
      ..repay_tx(),
      outputs: [
        lender_payout(name(), terms().repay_amount - short, reserve),
        f.borrower_payout(terms().collateral_lovelace),
      ],
    },
  )
}

test prop_repay_anywhere_in_the_window_succeeds(
  offset via fuzz.int_between(0, 899_000),
) {
  // The window is [repay_from, default_from): 900_000 ms in the fixtures.
  let start = repay_from() + offset
  repay(
    Transaction { ..repay_tx(), validity_range: range(start, start + 1000) },
  )
}

// Invariant 4: the collateral amount and its stake credential are fixed.

test prop_accept_with_another_collateral_fails(
  delta via fuzz.int_between(-1_000_000, 1_000_000),
) fail {
  expect delta != 0
  let o = loan_output()
  accept(with_loan(Output { ..o, value: assets.add(o.value, "", "", delta) }))
}

test prop_accept_with_another_stake_credential_fails(
  (hash, is_script) via fuzz.both(fuzz.bytearray_fixed(28), fuzz.bool()),
) fail {
  let credential = if is_script {
    Script(hash)
  } else {
    VerificationKey(hash)
  }
  expect credential != terms().lender_stake
  accept(
    with_loan(
      Output {
        ..loan_output(),
        address: Address {
          payment_credential: Script(policy),
          stake_credential: Some(Inline(credential)),
        },
      },
    ),
  )
}

// Invariant 5: accepted terms cannot change.

test prop_accept_changing_repay_amount_fails(
  repay_amount via fuzz.int_between(0, 200_000_000),
) fail {
  expect repay_amount != terms().repay_amount
  let changed = LoanTerms { ..terms(), repay_amount }
  accept(
    with_loan(
      Output { ..loan_output(), datum: InlineDatum(active_datum(changed)) },
    ),
  )
}

// Invariant 6: every loan pays the fee, and the fee is the rounded-up formula.

/// Fee vectors shared with the off-chain fee function
/// (`off-chain/src/yieldloan/fee.test.ts`): 10,000.000000 units at 500 ppm
/// fixed and 9,500 ppm a year. The expected values were computed outside
/// Aiken, so both implementations are checked against the same numbers.
test fee_vectors_shared_with_the_off_chain_code() {
  let s = ProtocolSettings {
    ..protocol_settings(),
    fee_fixed_ppm: 500,
    fee_per_year_ppm: 9_500,
  }
  let fee = fn(duration_ms: Int) {
    settings.protocol_fee(
      s,
      LoanTerms { ..terms(), principal_amount: 10_000_000_000, duration_ms },
    )
  }
  let day_ms = 86_400_000
  and {
    fee(600_000) == 5_001_808,
    fee(30 * day_ms) == 12_808_220,
    fee(60 * day_ms) == 20_616_439,
    fee(90 * day_ms) == 28_424_658,
    fee(180 * day_ms) == 51_849_316,
    fee(365 * day_ms) == 100_000_000,
  }
}

test prop_fee_is_the_formula_rounded_up(
  (p, t, fixed, per_year) via fuzz.tuple4(
    fuzz.int_between(1, 1_000_000_000_000),
    fuzz.int_between(0, 315_360_000_000),
    fuzz.int_between(0, 1_000_000),
    fuzz.int_between(0, 1_000_000),
  ),
) {
  let s = ProtocolSettings {
    ..protocol_settings(),
    fee_fixed_ppm: fixed,
    fee_per_year_ppm: per_year,
  }
  let fee = settings.protocol_fee(
    s,
    LoanTerms { ..terms(), principal_amount: p, duration_ms: t },
  )
  let exact = p * ( fixed * year_ms + per_year * t )
  let denominator = 1_000_000 * year_ms
  fee * denominator >= exact && ( fee - 1 ) * denominator < exact
}

test prop_accept_paying_less_than_the_fee_fails(
  short via fuzz.int_between(1, 500_000),
) fail {
  accept(
    Transaction {
      ..accept_tx(),
      outputs: [loan_output(), treasury_output(f.fee() - short)],
    },
  )
}

// Invariant 7: Settings never blocks cancel, repay or claim default, whatever it says.

test prop_cancel_repay_and_claim_ignore_settings(paused via fuzz.bool()) {
  let settings_ref = [
    settings_input(ProtocolSettings { ..protocol_settings(), paused }),
  ]
  and {
    cancel(Transaction { ..cancel_tx(), reference_inputs: settings_ref }),
    repay(Transaction { ..repay_tx(), reference_inputs: settings_ref }),
    claim(Transaction { ..claim_tx(), reference_inputs: settings_ref }),
  }
}

// Time: the repay window sits inside the term, and default comes after.

test prop_loan_window_is_ordered(
  (opened, duration, window, grace) via fuzz.tuple4(
    fuzz.int_between(0, 4_000_000_000_000),
    fuzz.int_between(60_000, year_ms),
    fuzz.int_between(0, 60_000),
    fuzz.int_between(0, year_ms),
  ),
) {
  let s = ProtocolSettings {
    ..protocol_settings(),
    repay_window_ms: window,
    grace_ms: grace,
  }
  let (from, default) = time.loan_window(
    opened,
    LoanTerms { ..terms(), duration_ms: duration },
    s,
  )
  let maturity = opened + duration
  from <= maturity && maturity <= default && from >= opened
}

// Time, model of the Active states: accept opens a loan only when its states
// come in order (before the window, repay window, claimable), so every Active
// state it can produce has an exit. Settings are fuzzed past their valid
// ranges, as they can change between offer and accept.

fn window_under(window: Int, grace: Int) -> (ProtocolSettings, Int, Int) {
  let s = ProtocolSettings {
    ..protocol_settings(),
    repay_window_ms: window,
    grace_ms: grace,
  }
  let maturity = f.opened_at + terms().duration_ms
  (s, maturity - window, maturity + grace)
}

fn active_at(from: Int, default: Int) -> PositionDatum {
  Active {
    terms: terms(),
    borrower_address: f.borrower_address(),
    reserve_lovelace: reserve,
    repay_from: from,
    default_from: default,
  }
}

fn accept_under(window: Int, grace: Int) -> Bool {
  let (s, from, default) = window_under(window, grace)
  let datum = active_at(from, default)
  let tx = with_loan(Output { ..loan_output(), datum: InlineDatum(datum) })
  accept(Transaction { ..tx, reference_inputs: [settings_input(s)] })
}

fn settings_fuzzer() -> Fuzzer<(Int, Int)> {
  let duration = terms().duration_ms
  fuzz.both(
    fuzz.int_between(-duration, 2 * duration),
    fuzz.int_between(-2 * duration, duration),
  )
}

fn is_ordered_under(window: Int, grace: Int) -> Bool {
  let (_, from, default) = window_under(window, grace)
  time.is_ordered(f.opened_at, from, default)
}

test prop_accept_of_an_unordered_loan_window_fails(
  (window, grace) via settings_fuzzer(),
) fail {
  expect !is_ordered_under(window, grace)
  accept_under(window, grace)
}

test prop_every_accepted_loan_can_be_repaid_and_then_claimed(
  (window, grace) via settings_fuzzer(),
) {
  let (_, from, default) = window_under(window, grace)
  if is_ordered_under(window, grace) {
    let datum = active_at(from, default)
    let at = fn(tx: Transaction) { position.spent(loan_ref, tx.inputs) }
    let repaid = Transaction {
      ..repay_tx(),
      validity_range: range(from, default),
    }
    let claimed = Transaction {
      ..claim_tx(),
      validity_range: range(default, default + 1000),
    }
    and {
      accept_under(window, grace),
      loan.repay(datum, at(repaid), repaid),
      loan.claim_default(datum, at(claimed), claimed),
    }
  } else {
    True
  }
}
