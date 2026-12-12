//// Cancel offer. Spec: Transactions 2.

use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{Transaction}
use yieldloan/offer
use yieldloan/position
use yieldloan/tests/fixtures.{
  attacker_key, cancel_tx, name, offer_input, offer_input_named, offer_ref,
  policy, terms,
} as f
use yieldloan/types.{LoanTerms, Offer, PositionDatum}

const router = #"9009900990099009900990099009900990099009900990099009900a"

fn offer_datum(t: LoanTerms) -> PositionDatum {
  Offer { terms: t, expires_at: f.expires_at }
}

fn cancel(datum: PositionDatum, tx: Transaction) -> Bool {
  offer.cancel(datum, position.spent(offer_ref, tx.inputs), tx)
}

fn script_lender() -> LoanTerms {
  LoanTerms { ..terms(), lender_address: address.from_script(router) }
}

test cancel_offer_signed_by_the_lender_succeeds() {
  cancel(offer_datum(terms()), cancel_tx())
}

test cancel_offer_by_a_script_lender_that_runs_succeeds() {
  cancel(
    offer_datum(script_lender()),
    Transaction {
      ..cancel_tx(),
      extra_signatories: [],
      withdrawals: [Pair(Script(router), 0)],
    },
  )
}

test cancel_offer_without_a_signature_fails() fail {
  cancel(
    offer_datum(terms()),
    Transaction { ..cancel_tx(), extra_signatories: [] },
  )
}

test cancel_offer_signed_by_someone_else_fails() fail {
  cancel(
    offer_datum(terms()),
    Transaction { ..cancel_tx(), extra_signatories: [attacker_key] },
  )
}

test cancel_offer_by_a_script_lender_that_does_not_run_fails() fail {
  cancel(
    offer_datum(script_lender()),
    Transaction { ..cancel_tx(), extra_signatories: [f.lender_key] },
  )
}

test cancel_offer_keeping_the_nft_fails() fail {
  cancel(offer_datum(terms()), Transaction { ..cancel_tx(), mint: assets.zero })
}

test cancel_offer_that_also_mints_fails() fail {
  cancel(
    offer_datum(terms()),
    Transaction {
      ..cancel_tx(),
      mint: assets.from_asset(policy, name(), -1) |> assets.add(policy, "x", 1),
    },
  )
}

test cancel_two_offers_in_one_transaction_fails() fail {
  let tx = cancel_tx()
  cancel(
    offer_datum(terms()),
    Transaction {
      ..tx,
      inputs: [offer_input(), offer_input_named(f.loan_ref, "other")],
      mint: assets.from_asset(policy, name(), -1)
        |> assets.add(policy, "other", -1),
    },
  )
}

test cancel_an_active_loan_fails() fail {
  cancel(f.active_datum(terms()), cancel_tx())
}

test spending_a_utxo_without_a_position_nft_fails() fail {
  let input = offer_input()
  let fake = transaction.Input {
    ..input,
    output: transaction.Output {
      ..input.output,
      value: assets.from_lovelace(f.reserve),
    },
  }
  cancel(offer_datum(terms()), Transaction { ..cancel_tx(), inputs: [fake] })
}
