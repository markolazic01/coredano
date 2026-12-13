//// oc/stake-deregister: SM-S09 (deregistration only at Close) and NP-16.

use cardano/assets
use cardano/transaction.{Transaction}
use stake/tests/fixtures.{
  active, borrower_wallet, close_tx, deregister, ended, lender_wallet, offer,
  other_id, pool_change_tx, position_id, publish, token, wallet_input,
} as f
use yieldloan/ids.{borrower_name, lender_name, state_name}

// SM-S09 passes: Close of an Offer or an Ended position.

test sm_s09_close_of_an_ended_position_deregisters() {
  publish(deregister(), close_tx(ended(0)))
}

test sm_s09_close_of_an_offer_deregisters() {
  publish(deregister(), close_tx(offer(0)))
}

// EC-11: the current holder of the lender token closes.
test sm_s09_a_new_holder_of_the_lender_token_deregisters() {
  publish(
    deregister(),
    Transaction {
      ..close_tx(ended(0)),
      inputs: [
        f.position_input(ended(0)),
        wallet_input(f.keeper_key, lender_name(position_id), 1),
      ],
    },
  )
}

// SM-S09 fails.

test np_16_sm_s09_deregistering_while_the_position_exists_fails() fail {
  publish(deregister(), pool_change_tx())
}

test sm_s09_deregistering_without_burning_the_state_token_fails() fail {
  publish(
    deregister(),
    Transaction {
      ..close_tx(ended(0)),
      mint: token(lender_name(position_id), -1),
    },
  )
}

test np_15_sm_s09_the_borrower_cannot_deregister() fail {
  publish(
    deregister(),
    Transaction {
      ..close_tx(ended(0)),
      inputs: [f.position_input(active(0)), borrower_wallet(0)],
      mint: token(state_name(position_id), -1)
        |> assets.merge(token(borrower_name(position_id, 0), -1)),
    },
  )
}

test sm_s09_burning_the_state_token_without_the_lender_token_fails() fail {
  publish(
    deregister(),
    Transaction {
      ..close_tx(ended(0)),
      inputs: [f.position_input(ended(0)), f.ada_input(f.keeper_key)],
      mint: token(state_name(position_id), -1),
    },
  )
}

test sm_s09_burning_another_positions_state_token_fails() fail {
  publish(
    deregister(),
    Transaction {
      ..close_tx(ended(0)),
      inputs: [lender_wallet()],
      mint: token(state_name(other_id), -1)
        |> assets.merge(token(lender_name(position_id), -1)),
    },
  )
}
