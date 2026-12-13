//// Attack by mutation (docs/v1/STATE_MACHINES.md section 9, SEC-02 to
//// SEC-14). Each valid transaction of `fixtures.ak`, one per redeemer, is
//// passed first; then the standard Cardano attacks are applied to it one at a
//// time, and every attacked transaction must be rejected.

use aiken/builtin
use aiken/collection/list
use aiken/interval.{Interval, IntervalBound, NegativeInfinity, PositiveInfinity}
use cardano/address.{Address, Inline, Script}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use price/admin
use yieldloan/ids
use yieldloan/tests/fixtures as f
use yieldloan/types.{
  ClaimDefault, Close, Collateral, GiveNotice, KeepLending, LoanTerms, Nothing,
  Offer, PositionDatum, PriceRecord, Proceeds, Renewable, Repay, SetPayouts,
  SpendAction, Take,
}

// ## The valid transactions

type Case {
  datum: PositionDatum,
  redeemer: SpendAction,
  tx: Transaction,
}

fn passes(c: Case) -> Bool {
  f.spend(c.datum, c.redeemer, c.tx)
}

fn pays() -> LoanTerms {
  LoanTerms { ..f.terms(), proceeds_to: Some(f.payee()) }
}

fn keep() -> LoanTerms {
  f.terms_with(KeepLending { until: f.until })
}

fn take() -> Case {
  Case { datum: f.offer_datum(f.terms(), 0), redeemer: Take, tx: f.take_tx() }
}

fn repay_proceeds() -> Case {
  Case {
    datum: f.active_datum(f.terms(), 0),
    redeemer: Repay,
    tx: f.repay_tx(),
  }
}

fn repay_payout() -> Case {
  Case {
    datum: f.active_datum(pays(), 0),
    redeemer: Repay,
    tx: f.repay_tx_for(
      pays(),
      [
        f.output(
          f.loan_address(),
          f.reserve_value(),
          f.ended_datum(pays(), 0, Nothing),
        ),
        f.tagged(
          f.payee(),
          assets.from_lovelace(2_000_000)
            |> f.with_principal(f.principal_amount),
        ),
      ],
    ),
  }
}

fn repay_repost() -> Case {
  Case {
    datum: f.active_datum(keep(), 0),
    redeemer: Repay,
    tx: f.repay_tx_for(
      keep(),
      [
        f.output(
          f.offer_address(),
          f.offer_value(),
          Offer { terms: keep(), cycle: 1, expires_at: f.until },
        ),
      ],
    ),
  }
}

fn claim_keep() -> Case {
  Case {
    datum: f.active_datum(f.terms(), 0),
    redeemer: ClaimDefault,
    tx: f.claim_tx(),
  }
}

fn claim_payout() -> Case {
  Case {
    datum: f.active_datum(pays(), 0),
    redeemer: ClaimDefault,
    tx: Transaction {
      ..f.claim_tx(),
      inputs: [f.active_input(pays(), 0)],
      outputs: [
        f.output(
          f.loan_address(),
          f.reserve_value(),
          f.ended_datum(pays(), 0, Nothing),
        ),
        f.tagged(f.payee(), assets.from_lovelace(f.collateral)),
      ],
    },
  }
}

const notice_upper = f.take_upper + 100_000

fn notice() -> Case {
  Case {
    datum: f.active_datum(f.terms_with(Renewable), 0),
    redeemer: GiveNotice,
    tx: f.notice_tx(notice_upper, f.due),
  }
}

fn payouts() -> Case {
  Case {
    datum: f.offer_datum(f.terms(), 0),
    redeemer: SetPayouts,
    tx: f.payouts_tx(
      f.offer_address(),
      f.offer_value(),
      f.offer_datum(f.terms(), 0),
      f.offer_datum(pays(), 0),
    ),
  }
}

fn close() -> Case {
  Case { datum: f.offer_datum(f.terms(), 0), redeemer: Close, tx: f.close_tx() }
}

// Every attack below starts from a transaction that passes.
test sec_valid_fixtures_pass() {
  and {
    f.mint_create(f.create_tx()),
    passes(take()),
    passes(repay_proceeds()),
    passes(repay_payout()),
    passes(repay_repost()),
    passes(claim_keep()),
    passes(claim_payout()),
    passes(notice()),
    passes(payouts()),
    passes(close()),
  }
}

// ## The attacks, as edits of a transaction

fn edit(c: Case, attack: fn(Transaction) -> Transaction) -> Case {
  Case { ..c, tx: attack(c.tx) }
}

fn at_script(o: Output) -> Bool {
  o.address.payment_credential == Script(f.policy)
}

/// Apply `change` to the outputs at the loan script.
fn position_output(tx: Transaction, change: fn(Output) -> Output) -> Transaction {
  Transaction {
    ..tx,
    outputs: list.map(
      tx.outputs,
      fn(o) {
        if at_script(o) {
          change(o)
        } else {
          o
        }
      },
    ),
  }
}

/// Apply `change` to the tagged payout outputs.
fn payout_output(tx: Transaction, change: fn(Output) -> Output) -> Transaction {
  Transaction {
    ..tx,
    outputs: list.map(
      tx.outputs,
      fn(o) {
        if o.datum == InlineDatum(f.id()) {
          change(o)
        } else {
          o
        }
      },
    ),
  }
}

fn short_lovelace(o: Output) -> Output {
  Output { ..o, value: assets.add(o.value, "", "", -1) }
}

fn short_principal(o: Output) -> Output {
  Output { ..o, value: f.with_principal(o.value, -1) }
}

fn junk(o: Output) -> Output {
  Output {
    ..o,
    value: assets.add(o.value, f.foreign.policy_id, f.foreign.asset_name, 1),
  }
}

fn third_party() -> Address {
  f.key_address(f.third_key)
}

fn to_third_party(o: Output) -> Output {
  Output { ..o, address: third_party() }
}

/// The position output at the loan script staked to another credential.
fn restaked(o: Output) -> Output {
  Output {
    ..o,
    address: Address {
      payment_credential: Script(f.policy),
      stake_credential: Some(Inline(Script(f.third_key))),
    },
  }
}

/// SEC-07: a datum far larger than a position's, of another shape.
fn oversized(o: Output) -> Output {
  let big: Data = list.repeat(#"ffffffffffffffffffffffffffffffff", 200)
  Output { ..o, datum: InlineDatum(big) }
}

fn with_datum(datum: PositionDatum) -> fn(Output) -> Output {
  fn(o) { Output { ..o, datum: InlineDatum(datum) } }
}

/// SEC-06: a second output at the loan script, 2 ADA without a datum.
fn dust(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    outputs: list.concat(
      tx.outputs,
      [f.pay(f.offer_address(), assets.from_lovelace(2_000_000))],
    ),
  }
}

const other_id: ByteArray =
  #"0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"

const other_ref =
  OutputReference { transaction_id: f.wallet_tx, output_index: 9 }

/// SEC-13: one more token minted under the loan policy.
fn extra_mint(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    mint: assets.add(tx.mint, f.policy, ids.lender_name(other_id), 1),
  }
}

fn add_input(tx: Transaction, input: Input) -> Transaction {
  Transaction { ..tx, inputs: list.concat(tx.inputs, [input]) }
}

/// SEC-14: another UTxO at the loan script spent in the same transaction.
fn script_input(tx: Transaction) -> Transaction {
  add_input(
    tx,
    Input {
      output_reference: other_ref,
      output: f.pay(f.offer_address(), assets.from_lovelace(2_000_000)),
    },
  )
}

/// SEC-04: a second position with the same terms, spent in the same
/// transaction, so the one payout output would satisfy both.
fn second_position(datum: PositionDatum) -> fn(Transaction) -> Transaction {
  fn(tx) {
    add_input(
      tx,
      Input {
        output_reference: other_ref,
        output: Output {
          address: f.loan_address(),
          value: assets.from_lovelace(f.collateral + f.reserve)
            |> assets.add(f.policy, ids.state_name(other_id), 1),
          datum: InlineDatum(datum),
          reference_script: None,
        },
      },
    )
  }
}

/// SEC-08: the holder's wallet (lender or borrower token) is not spent.
fn without_wallets(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    inputs: list.filter(
      tx.inputs,
      fn(i) { i.output.address.payment_credential == Script(f.policy) },
    ),
  }
}

fn shift(tx: Transaction, lower: Int, upper: Int) -> Transaction {
  expect Some(l) = interval_lower(tx)
  expect Some(u) = interval_upper(tx)
  Transaction { ..tx, validity_range: f.range(l + lower, u + upper) }
}

fn interval_lower(tx: Transaction) -> Option<Int> {
  when tx.validity_range.lower_bound.bound_type is {
    interval.Finite(t) -> Some(t)
    _ -> None
  }
}

fn interval_upper(tx: Transaction) -> Option<Int> {
  when tx.validity_range.upper_bound.bound_type is {
    interval.Finite(t) -> Some(t)
    _ -> None
  }
}

fn open_upper(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    validity_range: Interval {
      ..tx.validity_range,
      upper_bound: IntervalBound {
        bound_type: PositiveInfinity,
        is_inclusive: True,
      },
    },
  }
}

fn open_lower(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    validity_range: Interval {
      ..tx.validity_range,
      lower_bound: IntervalBound {
        bound_type: NegativeInfinity,
        is_inclusive: True,
      },
    },
  }
}

// ## SEC-02: value short by one

test sec_02_create_offer_principal_short_by_one_fails() fail {
  f.mint_create(position_output(f.create_tx(), short_principal))
}

test sec_02_create_offer_reserve_short_by_one_fails() fail {
  f.mint_create(
    f.create_tx_with(
      f.offer_datum(f.terms(), 0),
      f.offer_value() |> assets.add("", "", -1),
    ),
  )
}

test sec_02_take_collateral_short_by_one_fails() fail {
  passes(edit(take(), position_output(_, short_lovelace)))
}

test sec_02_repay_proceeds_short_by_one_fails() fail {
  passes(edit(repay_proceeds(), position_output(_, short_principal)))
}

test sec_02_repay_payout_short_by_one_fails() fail {
  passes(edit(repay_payout(), payout_output(_, short_principal)))
}

test sec_02_repay_repost_short_by_one_fails() fail {
  passes(edit(repay_repost(), position_output(_, short_principal)))
}

test sec_02_claim_keep_collateral_short_by_one_fails() fail {
  passes(edit(claim_keep(), position_output(_, short_lovelace)))
}

test sec_02_claim_payout_short_by_one_fails() fail {
  passes(edit(claim_payout(), payout_output(_, short_lovelace)))
}

test sec_02_notice_value_short_by_one_fails() fail {
  passes(edit(notice(), position_output(_, short_lovelace)))
}

test sec_02_payouts_value_short_by_one_fails() fail {
  passes(edit(payouts(), position_output(_, short_principal)))
}

// ## SEC-03: payout or position redirected

test sec_03_repay_payout_redirected_fails() fail {
  passes(edit(repay_payout(), payout_output(_, to_third_party)))
}

test sec_03_claim_payout_redirected_fails() fail {
  passes(edit(claim_payout(), payout_output(_, to_third_party)))
}

test sec_03_take_restaked_fails() fail {
  passes(edit(take(), position_output(_, restaked)))
}

test sec_03_repay_proceeds_restaked_fails() fail {
  passes(edit(repay_proceeds(), position_output(_, restaked)))
}

test sec_03_claim_keep_restaked_fails() fail {
  passes(edit(claim_keep(), position_output(_, restaked)))
}

test sec_03_notice_restaked_fails() fail {
  passes(edit(notice(), position_output(_, restaked)))
}

test sec_03_payouts_restaked_fails() fail {
  passes(edit(payouts(), position_output(_, restaked)))
}

test sec_03_create_offer_staked_fails() fail {
  f.mint_create(position_output(f.create_tx(), restaked))
}

// ## SEC-04: double satisfaction, two positions paid by one output

test sec_04_repay_payout_for_two_positions_fails() fail {
  passes(edit(repay_payout(), second_position(f.active_datum(pays(), 0))))
}

test sec_04_claim_payout_for_two_positions_fails() fail {
  passes(edit(claim_payout(), second_position(f.active_datum(pays(), 0))))
}

test sec_04_take_two_offers_one_active_fails() fail {
  passes(edit(take(), second_position(f.offer_datum(f.terms(), 0))))
}

test sec_04_repay_two_loans_one_ended_fails() fail {
  passes(edit(repay_proceeds(), second_position(f.active_datum(f.terms(), 0))))
}

// ## SEC-05: junk tokens on the position output

test sec_05_create_offer_with_junk_fails() fail {
  f.mint_create(position_output(f.create_tx(), junk))
}

test sec_05_take_with_junk_fails() fail {
  passes(edit(take(), position_output(_, junk)))
}

test sec_05_repay_proceeds_with_junk_fails() fail {
  passes(edit(repay_proceeds(), position_output(_, junk)))
}

test sec_05_repay_payout_with_junk_on_the_payout_fails() fail {
  passes(edit(repay_payout(), payout_output(_, junk)))
}

test sec_05_repay_repost_with_junk_fails() fail {
  passes(edit(repay_repost(), position_output(_, junk)))
}

test sec_05_claim_keep_with_junk_fails() fail {
  passes(edit(claim_keep(), position_output(_, junk)))
}

test sec_05_claim_payout_with_junk_on_the_payout_fails() fail {
  passes(edit(claim_payout(), payout_output(_, junk)))
}

test sec_05_notice_with_junk_fails() fail {
  passes(edit(notice(), position_output(_, junk)))
}

test sec_05_payouts_with_junk_fails() fail {
  passes(edit(payouts(), position_output(_, junk)))
}

// ## SEC-06: a dust output left at the loan script

test sec_06_create_with_dust_fails() fail {
  f.mint_create(dust(f.create_tx()))
}

test sec_06_take_with_dust_fails() fail {
  passes(edit(take(), dust))
}

test sec_06_repay_with_dust_fails() fail {
  passes(edit(repay_proceeds(), dust))
}

test sec_06_repay_repost_with_dust_fails() fail {
  passes(edit(repay_repost(), dust))
}

test sec_06_claim_with_dust_fails() fail {
  passes(edit(claim_keep(), dust))
}

test sec_06_notice_with_dust_fails() fail {
  passes(edit(notice(), dust))
}

test sec_06_payouts_with_dust_fails() fail {
  passes(edit(payouts(), dust))
}

test sec_06_close_with_dust_fails() fail {
  passes(edit(close(), dust))
}

// ## SEC-07: an oversized datum of another shape at the loan script

test sec_07_create_oversized_datum_fails() fail {
  f.mint_create(position_output(f.create_tx(), oversized))
}

test sec_07_create_offer_datum_with_an_extra_field_fails() fail {
  let offer: Data = f.offer_datum(f.terms(), 0)
  let padding: Data = list.repeat(#"ff", 100)
  let padded = builtin.constr_data(
    0,
    list.concat(builtin.unconstr_fields(offer), [padding]),
  )
  f.mint_create(
    position_output(
      f.create_tx(),
      fn(o) { Output { ..o, datum: InlineDatum(padded) } },
    ),
  )
}

test sec_07_take_oversized_datum_fails() fail {
  passes(edit(take(), position_output(_, oversized)))
}

test sec_07_repay_oversized_datum_fails() fail {
  passes(edit(repay_proceeds(), position_output(_, oversized)))
}

test sec_07_claim_oversized_datum_fails() fail {
  passes(edit(claim_keep(), position_output(_, oversized)))
}

test sec_07_notice_oversized_datum_fails() fail {
  passes(edit(notice(), position_output(_, oversized)))
}

test sec_07_payouts_oversized_datum_fails() fail {
  passes(edit(payouts(), position_output(_, oversized)))
}

// ## SEC-08: the holder (signer) is missing

test sec_08_create_without_spending_the_seed_fails() fail {
  let tx = f.create_tx()
  f.mint_create(
    Transaction {
      ..tx,
      inputs: list.filter(tx.inputs, fn(i) { i.output_reference != f.seed }),
    },
  )
}

test sec_08_claim_keep_without_the_lender_token_fails() fail {
  passes(edit(claim_keep(), without_wallets))
}

test sec_08_notice_without_a_holder_fails() fail {
  passes(edit(notice(), without_wallets))
}

test sec_08_payouts_without_the_lender_token_fails() fail {
  passes(edit(payouts(), without_wallets))
}

test sec_08_close_without_the_lender_token_fails() fail {
  passes(edit(close(), without_wallets))
}

test sec_08_admin_without_a_member_signature_fails() fail {
  admin.approves(
    [f.lender_key],
    1,
    Transaction { ..transaction.placeholder, extra_signatories: [f.third_key] },
  )
}

test sec_08_admin_with_the_member_signature_passes() {
  admin.approves(
    [f.lender_key],
    1,
    Transaction { ..transaction.placeholder, extra_signatories: [f.lender_key] },
  )
}

// ## SEC-09: validity range shifted by one

/// Take with the range `[upper - width, upper)` and a price observed at its
/// lower bound, so only the width changes.
fn take_width(width: Int) -> Case {
  let c = take()
  let lower = f.take_upper - width
  Case {
    ..c,
    tx: Transaction {
      ..c.tx,
      reference_inputs: [
        f.settings_input(f.protocol_settings()),
        f.price_input(PriceRecord { ..f.price(), as_of: lower }),
      ],
      validity_range: f.range(lower, f.take_upper),
    },
  }
}

const max_validity = 600_000

test sec_09_take_range_exactly_max_validity_passes() {
  passes(take_width(max_validity))
}

test sec_09_take_range_one_ms_too_wide_fails() fail {
  passes(take_width(max_validity + 1))
}

test sec_09_take_upper_one_ms_past_expires_at_fails() fail {
  let c = take()
  passes(
    Case {
      ..c,
      datum: Offer { terms: f.terms(), cycle: 0, expires_at: f.take_upper - 1 },
    },
  )
}

test sec_09_take_upper_at_expires_at_passes() {
  let c = take()
  passes(
    Case {
      ..c,
      datum: Offer { terms: f.terms(), cycle: 0, expires_at: f.take_upper },
    },
  )
}

test sec_09_take_lower_one_ms_before_the_price_fails() fail {
  let c = take()
  passes(
    Case {
      ..c,
      tx: Transaction {
        ..c.tx,
        validity_range: f.range(f.as_of - 1, f.as_of + 60_000),
      },
    },
  )
}

test sec_09_repay_one_ms_before_the_window_fails() fail {
  passes(edit(repay_proceeds(), shift(_, -1, 0)))
}

test sec_09_repay_one_ms_past_grace_fails() fail {
  let c = repay_proceeds()
  passes(
    Case {
      ..c,
      tx: Transaction {
        ..c.tx,
        validity_range: f.range(f.due, f.due + f.grace_ms + 1),
      },
    },
  )
}

test sec_09_claim_one_ms_early_fails() fail {
  passes(edit(claim_keep(), shift(_, -1, 0)))
}

test sec_09_notice_range_one_ms_wider_than_a_term_fails() fail {
  let c = notice()
  passes(
    Case {
      ..c,
      tx: Transaction {
        ..c.tx,
        validity_range: f.range(notice_upper - f.term_ms - 1, notice_upper),
      },
    },
  )
}

test sec_09_notice_upper_one_ms_later_moves_due_fails() fail {
  // With the upper bound one ms past the period's last moment, the honest due
  // date is the next period end; keeping the old one is rejected.
  let c = notice()
  let late = f.due - f.notice_ms + 1
  passes(
    Case {
      ..c,
      tx: Transaction { ..c.tx, validity_range: f.range(late - 30_000, late) },
    },
  )
}

// ## SEC-10: an unbounded validity range

test sec_10_take_open_upper_fails() fail {
  passes(edit(take(), open_upper))
}

test sec_10_take_open_lower_fails() fail {
  passes(edit(take(), open_lower))
}

test sec_10_repay_open_upper_fails() fail {
  passes(edit(repay_proceeds(), open_upper))
}

test sec_10_repay_open_lower_fails() fail {
  passes(edit(repay_proceeds(), open_lower))
}

test sec_10_claim_open_lower_fails() fail {
  passes(edit(claim_keep(), open_lower))
}

test sec_10_notice_open_upper_fails() fail {
  passes(edit(notice(), open_upper))
}

test sec_10_notice_open_lower_fails() fail {
  passes(edit(notice(), open_lower))
}

// ## SEC-11: the spent position's datum swapped for another state's

test sec_11_take_on_an_active_fails() fail {
  passes(Case { ..take(), datum: f.active_datum(f.terms(), 0) })
}

test sec_11_repay_on_an_offer_fails() fail {
  passes(Case { ..repay_proceeds(), datum: f.offer_datum(f.terms(), 0) })
}

test sec_11_claim_on_an_ended_fails() fail {
  passes(Case { ..claim_keep(), datum: f.ended_datum(f.terms(), 0, Proceeds) })
}

test sec_11_notice_on_a_dated_loan_fails() fail {
  passes(Case { ..notice(), datum: f.noticed_datum(f.due) })
}

test sec_11_close_on_an_active_fails() fail {
  passes(Case { ..close(), datum: f.active_datum(f.terms(), 0) })
}

test sec_11_repay_a_datum_hash_input_fails() fail {
  let c = repay_proceeds()
  passes(
    Case {
      ..c,
      tx: Transaction {
        ..c.tx,
        inputs: list.map(
          c.tx.inputs,
          fn(i) {
            if at_script(i.output) {
              Input {
                ..i,
                output: Output {
                  ..i.output,
                  datum: transaction.DatumHash(#"00"),
                },
              }
            } else {
              i
            }
          },
        ),
      },
    },
  )
}

// ## SEC-12: the output datum swapped for another valid datum

test sec_12_take_output_of_cycle_1_fails() fail {
  passes(
    edit(take(), position_output(_, with_datum(f.active_datum(f.terms(), 1)))),
  )
}

test sec_12_repay_proceeds_output_says_collateral_fails() fail {
  passes(
    edit(
      repay_proceeds(),
      position_output(_, with_datum(f.ended_datum(f.terms(), 0, Collateral))),
    ),
  )
}

test sec_12_repay_payout_output_says_proceeds_fails() fail {
  passes(
    edit(
      repay_payout(),
      position_output(_, with_datum(f.ended_datum(pays(), 0, Proceeds))),
    ),
  )
}

test sec_12_repay_repost_output_keeps_the_cycle_fails() fail {
  passes(
    edit(
      repay_repost(),
      position_output(_, with_datum(
        Offer { terms: keep(), cycle: 0, expires_at: f.until },
      )),
    ),
  )
}

test sec_12_claim_keep_output_says_nothing_fails() fail {
  passes(
    edit(
      claim_keep(),
      position_output(_, with_datum(f.ended_datum(f.terms(), 0, Nothing))),
    ),
  )
}

test sec_12_notice_output_due_one_period_later_fails() fail {
  passes(
    edit(
      notice(),
      position_output(_, with_datum(f.noticed_datum(f.due + f.term_ms))),
    ),
  )
}

test sec_12_payouts_output_back_to_an_active_fails() fail {
  passes(
    edit(payouts(), position_output(_, with_datum(f.active_datum(pays(), 0)))),
  )
}

// ## SEC-13: an extra mint under the loan policy

test sec_13_create_with_an_extra_mint_fails() fail {
  f.mint_create(extra_mint(f.create_tx()))
}

test sec_13_take_with_an_extra_mint_fails() fail {
  passes(edit(take(), extra_mint))
}

test sec_13_repay_with_an_extra_mint_fails() fail {
  passes(edit(repay_proceeds(), extra_mint))
}

test sec_13_claim_with_an_extra_mint_fails() fail {
  passes(edit(claim_keep(), extra_mint))
}

test sec_13_notice_with_an_extra_mint_fails() fail {
  passes(edit(notice(), extra_mint))
}

test sec_13_payouts_with_an_extra_mint_fails() fail {
  passes(edit(payouts(), extra_mint))
}

test sec_13_close_with_an_extra_mint_fails() fail {
  passes(edit(close(), extra_mint))
}

test sec_13_by_position_without_a_position_fails() fail {
  let tx = f.create_tx()
  f.mint_by_position(extra_mint(Transaction { ..tx, mint: assets.zero }))
}

// ## SEC-14: another loan script input spent in the same transaction

test sec_14_take_with_another_script_input_fails() fail {
  passes(edit(take(), script_input))
}

test sec_14_repay_with_another_script_input_fails() fail {
  passes(edit(repay_proceeds(), script_input))
}

test sec_14_claim_with_another_script_input_fails() fail {
  passes(edit(claim_keep(), script_input))
}

test sec_14_notice_with_another_script_input_fails() fail {
  passes(edit(notice(), script_input))
}

test sec_14_payouts_with_another_script_input_fails() fail {
  passes(edit(payouts(), script_input))
}

test sec_14_close_with_another_script_input_fails() fail {
  passes(edit(close(), script_input))
}

// ## NP-20: a wallet holding several position tokens

/// Another position's lender token and its borrower tokens of two cycles,
/// all in one UTxO.
fn others() -> assets.Assets {
  assets.from_asset(f.policy, ids.lender_name(other_id), 1)
    |> assets.add(f.policy, ids.borrower_name(other_id, 0), 1)
    |> assets.add(f.policy, ids.borrower_name(other_id, 1), 1)
}

fn is_wallet(address: Address) -> Bool {
  address.payment_credential != Script(f.policy)
}

/// Every wallet input also holds `others()` (several tokens in one UTxO) and
/// the first wallet output gets them back, as change.
fn fat_wallets(tx: Transaction) -> Transaction {
  let inputs = list.map(
    tx.inputs,
    fn(i) {
      if is_wallet(i.output.address) {
        Input {
          ..i,
          output: Output {
            ..i.output,
            value: assets.merge(i.output.value, others()),
          },
        }
      } else {
        i
      }
    },
  )
  let wallets = list.count(inputs, fn(i) { is_wallet(i.output.address) })
  let back = list.foldl(
    list.range(1, wallets),
    assets.zero,
    fn(_, acc) { assets.merge(acc, others()) },
  )
  let change = f.pay(f.key_address(f.lender_key), back)
  Transaction { ..tx, inputs, outputs: list.concat(tx.outputs, [change]) }
}

/// The action also burns the other position's lender token.
fn burns_another(tx: Transaction) -> Transaction {
  Transaction {
    ..fat_wallets(tx),
    mint: assets.add(tx.mint, f.policy, ids.lender_name(other_id), -1),
  }
}

/// The other position's borrower token is locked in the position output.
fn locks_another(tx: Transaction) -> Transaction {
  position_output(
    fat_wallets(tx),
    fn(o) {
      Output {
        ..o,
        value: assets.add(o.value, f.policy, ids.borrower_name(other_id, 0), 1),
      }
    },
  )
}

test np_20_every_action_passes_with_several_tokens_in_one_wallet_utxo() {
  and {
    f.mint_create(fat_wallets(f.create_tx())),
    passes(edit(take(), fat_wallets)),
    passes(edit(repay_proceeds(), fat_wallets)),
    passes(edit(repay_payout(), fat_wallets)),
    passes(edit(repay_repost(), fat_wallets)),
    passes(edit(claim_keep(), fat_wallets)),
    passes(edit(claim_payout(), fat_wallets)),
    passes(edit(notice(), fat_wallets)),
    passes(edit(payouts(), fat_wallets)),
    passes(edit(close(), fat_wallets)),
  }
}

/// Repay by a wallet that also holds this loan's lender token: the lender
/// token is untouched (only the borrower token of the cycle burns).
test np_20_repay_with_both_sides_in_one_utxo_passes() {
  let c = repay_proceeds()
  passes(
    edit(
      c,
      fn(tx) {
        let tx = fat_wallets(tx)
        Transaction {
          ..tx,
          inputs: list.map(
            tx.inputs,
            fn(i) {
              if is_wallet(i.output.address) {
                Input {
                  ..i,
                  output: Output {
                    ..i.output,
                    value: assets.add(
                      i.output.value,
                      f.policy,
                      f.lender_name(),
                      1,
                    ),
                  },
                }
              } else {
                i
              }
            },
          ),
        }
      },
    ),
  )
}

test np_20_repay_also_burning_the_same_loans_lender_token_fails() fail {
  passes(
    edit(
      repay_proceeds(),
      fn(tx) {
        Transaction {
          ..tx,
          mint: assets.add(tx.mint, f.policy, f.lender_name(), -1),
        }
      },
    ),
  )
}

test np_20_take_burning_another_positions_token_fails() fail {
  passes(edit(take(), burns_another))
}

test np_20_repay_burning_another_positions_token_fails() fail {
  passes(edit(repay_proceeds(), burns_another))
}

test np_20_repost_burning_another_positions_token_fails() fail {
  passes(edit(repay_repost(), burns_another))
}

test np_20_claim_burning_another_positions_token_fails() fail {
  passes(edit(claim_keep(), burns_another))
}

test np_20_notice_burning_another_positions_token_fails() fail {
  passes(edit(notice(), burns_another))
}

test np_20_payouts_burning_another_positions_token_fails() fail {
  passes(edit(payouts(), burns_another))
}

test np_20_close_burning_another_positions_token_fails() fail {
  passes(edit(close(), burns_another))
}

test np_20_create_burning_another_positions_token_fails() fail {
  f.mint_create(burns_another(f.create_tx()))
}

test np_20_take_locking_another_positions_token_fails() fail {
  passes(edit(take(), locks_another))
}

test np_20_repay_locking_another_positions_token_fails() fail {
  passes(edit(repay_proceeds(), locks_another))
}

test np_20_repost_locking_another_positions_token_fails() fail {
  passes(edit(repay_repost(), locks_another))
}

test np_20_claim_locking_another_positions_token_fails() fail {
  passes(edit(claim_keep(), locks_another))
}

test np_20_notice_locking_another_positions_token_fails() fail {
  passes(edit(notice(), locks_another))
}

test np_20_payouts_locking_another_positions_token_fails() fail {
  passes(edit(payouts(), locks_another))
}

test np_20_create_locking_another_positions_token_fails() fail {
  f.mint_create(locks_another(f.create_tx()))
}

/// A duplicate of a token that exists: Create minting a second lender token
/// of its own id, or the lender token of an existing position.
test np_20_create_minting_two_lender_tokens_fails() fail {
  let tx = f.create_tx()
  f.mint_create(
    Transaction {
      ..tx,
      mint: assets.add(tx.mint, f.policy, f.lender_name(), 1),
    },
  )
}

test np_20_create_minting_an_existing_positions_lender_token_fails() fail {
  let tx = f.create_tx()
  f.mint_create(
    Transaction {
      ..tx,
      mint: assets.from_asset(f.policy, f.state_name(), 1)
        |> assets.add(f.policy, ids.lender_name(other_id), 1),
    },
  )
}

/// Take minting a borrower token of an earlier cycle (one that may still sit
/// in a wallet) instead of this cycle's.
test np_20_take_minting_an_earlier_cycles_borrower_token_fails() fail {
  let tx = take().tx
  passes(
    Case {
      ..take(),
      tx: Transaction {
        ..tx,
        mint: assets.add(tx.mint, f.policy, ids.borrower_name(f.id(), 1), 1),
      },
    },
  )
}
