//// oc/mint: the mint handler's `ByPosition` redeemer, checklist SM-G03 and
//// NP-01 ("minted later"). `Create` is covered in `create.ak`.

use aiken/collection/list
use cardano/assets
use cardano/transaction.{Input, OutputReference, Transaction}
use yieldloan/tests/fixtures.{
  close_tx, create_tx, lender_wallet, mint_by_position, mint_create,
  offer_address, offer_datum, offer_value, payouts_tx, policy, position_ref,
  repay_tx, spend, state_name, take_tx, terms,
} as f
use yieldloan/types.{SetPayouts}

// ## SM-G03: ByPosition passes only when a position is spent

test sm_g03_take_mint_with_a_position_spent_passes() {
  mint_by_position(take_tx())
}

test sm_g03_repay_burn_with_a_position_spent_passes() {
  mint_by_position(repay_tx())
}

test sm_g03_close_burn_with_a_position_spent_passes() {
  mint_by_position(close_tx())
}

test sm_g03_no_position_spent_fails() fail {
  let tx = take_tx()
  mint_by_position(Transaction { ..tx, inputs: list.drop(tx.inputs, 1) })
}

test sm_g03_stray_script_input_is_not_a_position_fails() fail {
  let tx = take_tx()
  let stray = Input {
    output_reference: OutputReference { ..position_ref, output_index: 3 },
    output: f.pay(offer_address(), assets.from_lovelace(5_000_000)),
  }
  mint_by_position(
    Transaction { ..tx, inputs: [stray, ..list.drop(tx.inputs, 1)] },
  )
}

test sm_g03_lender_token_at_the_script_is_not_a_position_fails() fail {
  let tx = take_tx()
  let fake = Input {
    output_reference: OutputReference { ..position_ref, output_index: 3 },
    output: f.pay(
      offer_address(),
      assets.from_lovelace(5_000_000)
        |> assets.add(policy, f.lender_name(), 1),
    ),
  }
  mint_by_position(
    Transaction { ..tx, inputs: [fake, ..list.drop(tx.inputs, 1)] },
  )
}

test sm_g03_position_of_another_policy_fails() fail {
  mint_by_position(Transaction { ..take_tx(), inputs: [lender_wallet()] })
}

/// NP-01: a second state token minted later, beside an action that mints
/// nothing, is refused by that action's spend rule.
test sm_g03_np_01_state_token_minted_beside_set_payouts_fails() fail {
  let tx = Transaction {
    ..payouts_tx(
      offer_address(),
      offer_value(),
      offer_datum(terms(), 0),
      offer_datum(terms(), 0),
    ),
    mint: assets.from_asset(policy, state_name(), 1),
  }
  and {
    mint_by_position(tx),
    spend(offer_datum(terms(), 0), SetPayouts, tx),
  }
}

test sm_g03_create_redeemer_cannot_burn_fails() fail {
  mint_create(
    Transaction {
      ..create_tx(),
      mint: assets.from_asset(policy, state_name(), -1)
        |> assets.add(policy, f.lender_name(), -1),
    },
  )
}
