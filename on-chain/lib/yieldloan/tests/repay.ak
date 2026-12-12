//// Repay. Spec: Transactions 4 and Payout tag.

use aiken/interval
use cardano/assets
use cardano/transaction.{NoDatum, Output, Transaction}
use yieldloan/loan
use yieldloan/payout
use yieldloan/position
use yieldloan/tests/fixtures.{
  active_datum, attacker_key, borrower_payout, default_from, lender_payout,
  loan_input, loan_input_named, loan_ref, name, policy, range, repay_from,
  repay_tx, reserve, terms,
} as f
use yieldloan/types.{LoanTerms, Offer, PositionDatum}

fn repay_with(datum: PositionDatum, tx: Transaction) -> Bool {
  loan.repay(datum, position.spent(loan_ref, tx.inputs), tx)
}

fn repay(tx: Transaction) -> Bool {
  repay_with(active_datum(terms()), tx)
}

fn with_payouts(outputs: List<Output>) -> Transaction {
  Transaction { ..repay_tx(), outputs }
}

fn collateral() -> Int {
  terms().collateral_lovelace
}

test repay_succeeds() {
  repay(repay_tx())
}

test repay_just_before_default_from_succeeds() {
  repay(
    Transaction {
      ..repay_tx(),
      validity_range: range(default_from() - 1000, default_from()),
    },
  )
}

// Time.

test repay_before_repay_from_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      validity_range: range(repay_from() - 1, repay_from() + 1000),
    },
  )
}

test repay_reaching_default_from_fails() fail {
  repay(
    Transaction {
      ..repay_tx(),
      validity_range: range(default_from() - 1000, default_from() + 1),
    },
  )
}

test repay_with_no_upper_bound_fails() fail {
  repay(
    Transaction { ..repay_tx(), validity_range: interval.after(repay_from()) },
  )
}

// The lender's payout.

test repay_paying_the_lender_less_than_repay_amount_fails() fail {
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount - 1, reserve),
      borrower_payout(collateral()),
    ],
  )
    |> repay
}

test repay_keeping_the_reserve_fails() fail {
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount, reserve - 1),
      borrower_payout(collateral()),
    ],
  )
    |> repay
}

test repay_without_the_payout_tag_fails() fail {
  with_payouts(
    [
      Output {
        ..lender_payout(name(), terms().repay_amount, reserve),
        datum: NoDatum,
      },
      borrower_payout(collateral()),
    ],
  )
    |> repay
}

test repay_tagged_with_another_position_fails() fail {
  with_payouts(
    [
      lender_payout("other", terms().repay_amount, reserve),
      borrower_payout(collateral()),
    ],
  )
    |> repay
}

test repay_to_the_lender_key_with_another_stake_fails() fail {
  with_payouts(
    [
      Output {
        ..lender_payout(name(), terms().repay_amount, reserve),
        address: f.key_address(f.lender_key),
      },
      borrower_payout(collateral()),
    ],
  )
    |> repay
}

// The borrower's payout.

test repay_keeping_part_of_the_collateral_fails() fail {
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount, reserve),
      borrower_payout(collateral() - 1),
    ],
  )
    |> repay
}

test repay_sending_the_collateral_elsewhere_fails() fail {
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount, reserve),
      Output {
        ..borrower_payout(collateral()),
        address: f.key_address(attacker_key),
      },
    ],
  )
    |> repay
}

test repay_with_one_output_for_lender_and_borrower_fails() fail {
  // Lender and borrower share an address: the tagged lender payout must not
  // count as the borrower's payout too.
  let t = LoanTerms { ..terms(), lender_address: f.borrower_address() }
  repay_with(
    active_datum(t),
    with_payouts(
      [
        Output {
          ..lender_payout(name(), t.repay_amount, reserve + collateral()),
          address: f.borrower_address(),
        },
      ],
    ),
  )
}

// The NFT and double satisfaction.

test repay_keeping_the_nft_fails() fail {
  repay(Transaction { ..repay_tx(), mint: assets.zero })
}

test repay_two_loans_in_one_transaction_fails() fail {
  // Double satisfaction: two loans of the same lender and borrower, each
  // payout tagged for its own position. Invariant 8 still refuses the
  // transaction, because it spends two positions.
  let tx = repay_tx()
  repay(
    Transaction {
      ..tx,
      inputs: [
        loan_input(),
        loan_input_named(f.offer_ref, "other"),
        ..tx.inputs
      ],
      outputs: [
        lender_payout(name(), terms().repay_amount, reserve),
        lender_payout("other", terms().repay_amount, reserve),
        borrower_payout(collateral()),
        borrower_payout(collateral()),
      ],
      mint: assets.from_asset(policy, name(), -1)
        |> assets.add(policy, "other", -1),
    },
  )
}

test repay_two_loans_with_one_payout_fails() fail {
  let tx = repay_tx()
  repay(
    Transaction {
      ..tx,
      inputs: [
        loan_input(),
        loan_input_named(f.offer_ref, "other"),
        ..tx.inputs
      ],
      mint: assets.from_asset(policy, name(), -1)
        |> assets.add(policy, "other", -1),
    },
  )
}

test repay_an_offer_fails() fail {
  repay_with(Offer { terms: terms(), expires_at: f.expires_at }, repay_tx())
}

test payout_tag_is_the_bare_position_name() {
  // INTERFACES.md section 1: the tag is `B <32 bytes>`, not a constructor.
  let tag: Data = name()
  payout.tag(name()) == transaction.InlineDatum(tag)
}

const junk_policy = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

fn with_junk(o: Output) -> Output {
  Output { ..o, value: assets.add(o.value, junk_policy, "junk", 1) }
}

test repay_with_a_foreign_token_in_the_lender_payout_fails() fail {
  with_payouts(
    [
      with_junk(lender_payout(name(), terms().repay_amount, reserve)),
      borrower_payout(collateral()),
    ],
  )
    |> repay
}

test repay_with_a_foreign_token_in_the_borrower_payout_fails() fail {
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount, reserve),
      with_junk(borrower_payout(collateral())),
    ],
  )
    |> repay
}

test repay_returning_the_collateral_with_principal_tokens_fails() fail {
  // Not even the principal asset may ride along with the borrower's ADA.
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount, reserve),
      Output {
        ..borrower_payout(collateral()),
        value: assets.add(
          assets.from_lovelace(collateral()),
          terms().principal_asset.policy_id,
          terms().principal_asset.asset_name,
          1,
        ),
      },
    ],
  )
    |> repay
}

test repay_overpaying_the_lender_in_the_principal_asset_succeeds() {
  with_payouts(
    [
      lender_payout(name(), terms().repay_amount + 5, reserve + 1_000_000),
      borrower_payout(collateral() + 1_000_000),
    ],
  )
    |> repay
}
