//// oc/props: property tests over the rules of spec 4.1. `just check` runs
//// them with a fixed seed (42) and 200 cases each, so every run explores the
//// same inputs. Checklist SM-T05, SM-T07, SM-N03, SM-R02, SM-D01, SM-G06,
//// SM-G07, NP-08, NP-11.

use aiken/fuzz
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{OutputReference, Transaction}
use yieldloan/ids
use yieldloan/settings
use yieldloan/tests/fixtures.{
  active_datum, active_input, active_value, claim_from, claim_tx, clock,
  collateral, due, lender_wallet, loan_address, offer_address, offer_datum,
  offer_value, payouts_tx, policy, price, price_input, protocol_settings, range,
  repay_from, repay_tx, reserve, settings_input, spend, state_name, take_tx,
  take_tx_out, take_upper, term_ms, terms, terms_with,
} as f
use yieldloan/time
use yieldloan/types.{
  Active, ClaimDefault, GiveNotice, LoanClock, LoanTerms, Offer, PositionDatum,
  PriceRecord, Renewable, Repay, SetPayouts, Take, bps, lovelace_per_ada,
}

// ## SM-T05: the collateral formula

/// `collateral` is the least amount, at or above the floor, whose value at
/// the price covers `ratio x principal`.
test prop_sm_t05_collateral_is_the_least_sufficient(
  (principal, ratio, num, den, floor) via fuzz.tuple5(
    fuzz.int_between(1, 10_000_000_000_000),
    fuzz.int_between(10_000, 50_000),
    fuzz.int_between(1, 1_000_000_000),
    fuzz.int_between(1, 1_000_000),
    fuzz.int_between(1, 1_000_000_000_000),
  ),
) {
  let t = LoanTerms {
    ..terms(),
    principal_amount: principal,
    ratio_bps: ratio,
    min_collateral_lovelace: floor,
  }
  let c = settings.collateral(t, PriceRecord { num, den, as_of: 0 })
  let need = principal * ratio * lovelace_per_ada * den
  and {
    c >= floor,
    c * bps * num >= need,
    c == floor || ( c - 1 ) * bps * num < need,
  }
}

/// Independent statement of the formula, for the handler properties.
fn expected_collateral(num: Int) -> Int {
  let need = f.principal_amount * f.ratio_bps * lovelace_per_ada
  let d = bps * num
  let c = ( need + d - 1 ) / d
  if c > f.min_collateral {
    c
  } else {
    f.min_collateral
  }
}

fn take_at(num: Int, c: Int) -> Bool {
  let tx = take_tx_out(
    f.output(
      loan_address(),
      assets.from_lovelace(c + reserve)
        |> assets.add(policy, state_name(), 1),
      Active {
        terms: terms(),
        cycle: 0,
        collateral_lovelace: c,
        opened_at: take_upper,
        due: Some(due),
        clock: clock(),
      },
    ),
  )
  spend(
    offer_datum(terms(), 0),
    Take,
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(protocol_settings()),
        price_input(PriceRecord { ..price(), num, den: 1 }),
      ],
    },
  )
}

/// Any price inside the Settings bounds: Take accepts exactly the formula.
test prop_sm_t05_take_accepts_the_formula(
  num via fuzz.int_between(10_000, 100_000_000),
) {
  take_at(num, expected_collateral(num))
}

/// ... and refuses one lovelace less (the floor is 2 ADA, below 3 ADA at the
/// highest price, so the price term always decides here).
test prop_sm_t05_take_refuses_one_lovelace_less(
  num via fuzz.int_between(10_000, 100_000_000),
) fail {
  take_at(num, expected_collateral(num) - 1)
}

// ## SM-T07 / NP-11: the Active output

/// Any stake credential other than the position's stake script is refused.
test prop_sm_t07_any_other_stake_credential_fails(
  (hash, is_script) via fuzz.both(fuzz.bytearray_fixed(28), fuzz.bool()),
) fail {
  let credential = if is_script {
    Script(hash)
  } else {
    VerificationKey(hash)
  }
  spend(
    offer_datum(terms(), 0),
    Take,
    take_tx_out(
      f.output(
        Address {
          payment_credential: Script(policy),
          stake_credential: Some(Inline(credential)),
        },
        active_value(),
        active_datum(terms(), 0),
      ),
    ),
  )
}

/// Any extra token at the Active output is refused.
test prop_np_11_any_extra_token_at_take_fails(
  (policy_id, name, quantity) via fuzz.tuple3(
    fuzz.bytearray_fixed(28),
    fuzz.bytearray_between(0, 32),
    fuzz.int_between(1, 1_000_000),
  ),
) fail {
  spend(
    offer_datum(terms(), 0),
    Take,
    take_tx_out(
      f.output(
        loan_address(),
        active_value() |> assets.add(policy_id, name, quantity),
        active_datum(terms(), 0),
      ),
    ),
  )
}

// ## SM-N03: the notice due date

test prop_sm_n03_notice_due_is_the_first_period_end(
  (opened_at, term, delta, notice) via fuzz.tuple4(
    fuzz.int_between(0, 1_000_000_000_000),
    fuzz.int_between(1, 10_000_000_000),
    fuzz.int_between(-1_000_000, 1_000_000_000_000),
    fuzz.int_between(0, 10_000_000_000),
  ),
) {
  let upper = opened_at + delta
  let d = time.notice_due(opened_at, term, upper, notice)
  and {
    ( d - opened_at ) % term == 0,
    d - opened_at >= term,
    d >= upper + notice,
    d - opened_at == term || d - term < upper + notice,
  }
}

fn renewable() -> LoanTerms {
  terms_with(Renewable)
}

fn notice_at(upper: Int, due_at: Int) -> Bool {
  spend(active_datum(renewable(), 0), GiveNotice, f.notice_tx(upper, due_at))
}

fn first_period_end(upper: Int) -> Int {
  let k = ( upper + f.notice_ms - take_upper + term_ms - 1 ) / term_ms
  take_upper + if k < 1 {
    1
  } else {
    k
  } * term_ms
}

test prop_sm_n03_notice_sets_the_first_period_end(
  offset via fuzz.int_between(30_000, 90_000_000),
) {
  let upper = take_upper + offset
  notice_at(upper, first_period_end(upper))
}

test prop_sm_n03_ec_06_notice_one_period_off_fails(
  (offset, later) via fuzz.both(
    fuzz.int_between(30_000, 90_000_000),
    fuzz.bool(),
  ),
) fail {
  let upper = take_upper + offset
  let d = first_period_end(upper)
  notice_at(
    upper,
    if later {
      d + term_ms
    } else {
      d - term_ms
    },
  )
}

// ## SM-R02, SM-D01, SM-G07: dates and windows

/// For any admitted clock and term, a loan opens before its window, and the
/// repay window and the claim period meet with no gap and no overlap.
test prop_sm_g07_windows_are_ordered_with_no_gap_and_no_overlap(
  (window, extra, grace, opened_at, probe) via fuzz.tuple5(
    fuzz.int_between(1, 10_000_000_000),
    fuzz.int_between(1, 10_000_000_000),
    fuzz.int_between(0, 10_000_000_000),
    fuzz.int_between(0, 1_000_000_000_000),
    fuzz.int_between(0, 30_000_000_000),
  ),
) {
  let term = window + extra
  let d = opened_at + term
  let t = d - window + probe
  and {
    opened_at < d - window,
    d - window < d,
    d <= d + grace,
    time.in_repay_window(t, t + 1, d, window, grace) != time.claim_open(
      t,
      d,
      grace,
    ),
  }
}

fn repay_in(lower: Int, upper: Int) -> Bool {
  spend(
    active_datum(terms(), 0),
    Repay,
    Transaction { ..repay_tx(), validity_range: range(lower, upper) },
  )
}

test prop_sm_r02_repay_inside_the_window_passes(
  (start, width) via fuzz.both(
    fuzz.int_between(1_001_860_000, 1_001_979_999),
    fuzz.int_between(1, 120_000),
  ),
) {
  let end = if start + width > claim_from {
    claim_from
  } else {
    start + width
  }
  repay_in(start, end)
}

test prop_sm_r02_np_03_repay_before_the_window_fails(
  early via fuzz.int_between(1, 1_000_000_000),
) fail {
  repay_in(repay_from - early, repay_from + 1_000)
}

test prop_sm_r02_np_03_repay_after_grace_fails(
  late via fuzz.int_between(1, 1_000_000_000),
) fail {
  repay_in(claim_from - 1_000, claim_from + late)
}

fn claim_at(lower: Int) -> Bool {
  spend(
    active_datum(terms(), 0),
    ClaimDefault,
    Transaction { ..claim_tx(), validity_range: range(lower, lower + 1_000) },
  )
}

test prop_sm_d01_claim_from_due_plus_grace_passes(
  late via fuzz.int_between(0, 1_000_000_000_000),
) {
  claim_at(claim_from + late)
}

test prop_sm_d01_np_06_claim_before_due_plus_grace_fails(
  early via fuzz.int_between(1, 1_000_000_000),
) fail {
  claim_at(claim_from - early)
}

// ## NP-08: SetPayouts and GiveNotice change nothing else

fn mutate_offer(which: Int, delta: Int) -> PositionDatum {
  let t = LoanTerms {
    ..terms(),
    rewards_to: Some(f.payee()),
    proceeds_to: Some(f.payee()),
  }
  when which is {
    0 ->
      Offer {
        terms: LoanTerms { ..t, principal_amount: t.principal_amount + delta },
        cycle: 0,
        expires_at: f.expires_at,
      }
    1 ->
      Offer {
        terms: LoanTerms { ..t, ratio_bps: t.ratio_bps + delta },
        cycle: 0,
        expires_at: f.expires_at,
      }
    2 ->
      Offer {
        terms: LoanTerms { ..t, term_ms: t.term_ms + delta },
        cycle: 0,
        expires_at: f.expires_at,
      }
    3 ->
      Offer {
        terms: LoanTerms {
          ..t,
          min_collateral_lovelace: t.min_collateral_lovelace + delta,
        },
        cycle: 0,
        expires_at: f.expires_at,
      }
    4 ->
      Offer {
        terms: LoanTerms { ..t, end: types.KeepLending { until: delta } },
        cycle: 0,
        expires_at: f.expires_at,
      }
    5 -> Offer { terms: t, cycle: delta, expires_at: f.expires_at }
    _ -> Offer { terms: t, cycle: 0, expires_at: f.expires_at + delta }
  }
}

test prop_np_08_set_payouts_changing_anything_else_fails(
  (which, delta) via fuzz.both(
    fuzz.int_between(0, 6),
    fuzz.int_between(1, 1_000_000),
  ),
) fail {
  spend(
    offer_datum(terms(), 0),
    SetPayouts,
    payouts_tx(
      offer_address(),
      offer_value(),
      offer_datum(terms(), 0),
      mutate_offer(which, delta),
    ),
  )
}

test prop_np_08_set_payouts_to_any_payable_key_passes(
  (a, b) via fuzz.both(fuzz.bytearray_fixed(28), fuzz.bytearray_fixed(28)),
) {
  spend(
    offer_datum(terms(), 0),
    SetPayouts,
    payouts_tx(
      offer_address(),
      offer_value(),
      offer_datum(terms(), 0),
      offer_datum(
        LoanTerms {
          ..terms(),
          rewards_to: Some(f.key_address(a)),
          proceeds_to: Some(address.from_script(b)),
        },
        0,
      ),
    ),
  )
}

fn mutate_active(which: Int, delta: Int) -> PositionDatum {
  let t = renewable()
  let d = Some(f.due)
  when which is {
    0 ->
      Active {
        terms: t,
        cycle: 0,
        collateral_lovelace: collateral + delta,
        opened_at: take_upper,
        due: d,
        clock: clock(),
      }
    1 ->
      Active {
        terms: t,
        cycle: delta,
        collateral_lovelace: collateral,
        opened_at: take_upper,
        due: d,
        clock: clock(),
      }
    2 ->
      Active {
        terms: t,
        cycle: 0,
        collateral_lovelace: collateral,
        opened_at: take_upper + delta,
        due: d,
        clock: clock(),
      }
    3 ->
      Active {
        terms: t,
        cycle: 0,
        collateral_lovelace: collateral,
        opened_at: take_upper,
        due: d,
        clock: LoanClock { ..clock(), grace_ms: clock().grace_ms + delta },
      }
    _ ->
      Active {
        terms: LoanTerms { ..t, rewards_to: Some(f.payee()) },
        cycle: 0,
        collateral_lovelace: collateral,
        opened_at: take_upper,
        due: d,
        clock: clock(),
      }
  }
}

test prop_np_08_notice_changing_anything_else_fails(
  (which, delta) via fuzz.both(
    fuzz.int_between(0, 4),
    fuzz.int_between(1, 1_000_000),
  ),
) fail {
  spend(
    active_datum(renewable(), 0),
    GiveNotice,
    Transaction {
      ..f.notice_tx(take_upper + 100_000, f.due),
      inputs: [active_input(renewable(), 0), lender_wallet()],
      outputs: [
        f.output(loan_address(), active_value(), mutate_active(which, delta)),
      ],
    },
  )
}

// ## SM-G06: identifiers are unique

test prop_sm_g06_borrower_names_differ_per_cycle(
  (a, b) via fuzz.both(fuzz.int_between(0, 10_000), fuzz.int_between(0, 10_000)),
) {
  let pid = f.id()
  a == b == ( ids.borrower_name(pid, a) == ids.borrower_name(pid, b) )
}

test prop_sm_g06_position_ids_differ_per_seed(
  (a, b) via fuzz.both(fuzz.int_between(0, 1_000), fuzz.int_between(0, 1_000)),
) {
  let id_of = fn(i) {
    ids.position_id(OutputReference { ..f.seed, output_index: i })
  }
  a == b == ( id_of(a) == id_of(b) )
}

test prop_sm_g06_token_names_never_collide(
  (a, b) via fuzz.both(fuzz.int_between(0, 1_000), fuzz.int_between(0, 1_000)),
) {
  let id_a = ids.position_id(OutputReference { ..f.seed, output_index: a })
  let id_b = ids.position_id(OutputReference { ..f.seed, output_index: b })
  and {
    ids.state_name(id_a) != ids.lender_name(id_b),
    ids.state_name(id_a) != ids.borrower_name(id_b, a),
    ids.lender_name(id_a) != ids.borrower_name(id_b, b),
  }
}

test props_take_fixture_is_valid() {
  spend(offer_datum(terms(), 0), Take, take_tx())
}
