//// Claim default. Spec: Transactions 5.

use aiken/interval
use cardano/assets
use cardano/transaction.{NoDatum, Output, Transaction}
use yieldloan/loan
use yieldloan/position
use yieldloan/tests/fixtures.{
  active_datum, claim_tx, default_from, lender_payout, loan_input,
  loan_input_named, loan_ref, name, policy, range, reserve, terms,
} as f
use yieldloan/types.{Offer, PositionDatum}

fn claim_with(datum: PositionDatum, tx: Transaction) -> Bool {
  loan.claim_default(datum, position.spent(loan_ref, tx.inputs), tx)
}

fn claim(tx: Transaction) -> Bool {
  claim_with(active_datum(terms()), tx)
}

fn owed() -> Int {
  terms().collateral_lovelace + reserve
}

test claim_default_succeeds() {
  claim(claim_tx())
}

test claim_default_with_no_upper_bound_succeeds() {
  claim(
    Transaction { ..claim_tx(), validity_range: interval.after(default_from()) },
  )
}

test claim_default_before_default_from_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      validity_range: range(default_from() - 1, default_from() + 1000),
    },
  )
}

test claim_default_with_no_lower_bound_fails() fail {
  claim(Transaction { ..claim_tx(), validity_range: interval.everything })
}

test claim_default_paying_the_lender_less_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      outputs: [lender_payout(name(), 0, owed() - 1)],
    },
  )
}

test claim_default_without_the_payout_tag_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      outputs: [Output { ..lender_payout(name(), 0, owed()), datum: NoDatum }],
    },
  )
}

test claim_default_paying_someone_else_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      outputs: [
        Output {
          ..lender_payout(name(), 0, owed()),
          address: f.key_address(f.attacker_key),
        },
      ],
    },
  )
}

test claim_default_keeping_the_nft_fails() fail {
  claim(Transaction { ..claim_tx(), mint: assets.zero })
}

test claim_two_loans_in_one_transaction_fails() fail {
  let tx = claim_tx()
  claim(
    Transaction {
      ..tx,
      inputs: [
        loan_input(),
        loan_input_named(f.offer_ref, "other"),
        ..tx.inputs
      ],
      outputs: [
        lender_payout(name(), 0, owed()),
        lender_payout("other", 0, owed()),
      ],
      mint: assets.from_asset(policy, name(), -1)
        |> assets.add(policy, "other", -1),
    },
  )
}

test claim_an_offer_fails() fail {
  claim_with(Offer { terms: terms(), expires_at: f.expires_at }, claim_tx())
}

const junk_policy = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

fn with_junk(o: Output) -> Output {
  Output { ..o, value: assets.add(o.value, junk_policy, "junk", 1) }
}

test claim_default_with_a_foreign_token_in_the_payout_fails() fail {
  claim(
    Transaction {
      ..claim_tx(),
      outputs: [with_junk(lender_payout(name(), 0, owed()))],
    },
  )
}
