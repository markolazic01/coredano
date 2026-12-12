//// oc/close: Close (spec 4.1, UC8), checklist SM-X01 to SM-X04, EC-10,
//// EC-13 for Close.

use aiken/collection/pairs
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{Transaction}
use yieldloan/tests/fixtures.{
  abstain, active_datum, active_value, close_tx, close_tx_from, delegate_pool,
  deregister, ended_datum, key_address, loan_address, offer_address, offer_datum,
  offer_value, policy, proceeds_value, reserve_value, spend, stake, state_name,
  terms, third_key, wallet_input,
} as f
use yieldloan/types.{Close, Collateral, Nothing, Proceeds}

fn close(tx: Transaction) -> Bool {
  spend(offer_datum(terms(), 0), Close, tx)
}

// ## SM-X01: Offer or Ended only

test sm_x01_close_offer_passes() {
  close(close_tx())
}

test sm_x01_close_ended_proceeds_passes() {
  let datum = ended_datum(terms(), 0, Proceeds)
  spend(datum, Close, close_tx_from(loan_address(), proceeds_value(), datum))
}

test sm_x01_close_ended_collateral_passes() {
  let datum = ended_datum(terms(), 0, Collateral)
  spend(datum, Close, close_tx_from(loan_address(), active_value(), datum))
}

test sm_x01_close_ended_nothing_passes() {
  let datum = ended_datum(terms(), 0, Nothing)
  spend(datum, Close, close_tx_from(loan_address(), reserve_value(), datum))
}

test sm_x01_close_active_fails() fail {
  let datum = active_datum(terms(), 0)
  spend(datum, Close, close_tx_from(loan_address(), active_value(), datum))
}

// ## SM-X02: the lender token present; burns exactly -1 state and -1 lender

test sm_x02_no_lender_token_fails() fail {
  let tx = close_tx()
  expect [position, _] = tx.inputs
  close(
    Transaction {
      ..tx,
      inputs: [
        position,
        wallet_input(5, third_key, assets.from_lovelace(5_000_000)),
      ],
      mint: assets.from_asset(policy, state_name(), -1),
    },
  )
}

test sm_x02_lender_token_not_in_inputs_fails() fail {
  let tx = close_tx()
  expect [position, _] = tx.inputs
  close(
    Transaction {
      ..tx,
      inputs: [
        position,
        wallet_input(5, third_key, assets.from_lovelace(5_000_000)),
      ],
    },
  )
}

test sm_x02_state_token_kept_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      mint: assets.from_asset(policy, f.lender_name(), -1),
      outputs: [
        f.output(offer_address(), offer_value(), offer_datum(terms(), 0)),
      ],
    },
  )
}

test sm_x02_only_the_state_token_burned_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      mint: assets.from_asset(policy, state_name(), -1),
    },
  )
}

test sm_x02_only_the_lender_token_burned_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      mint: assets.from_asset(policy, f.lender_name(), -1),
    },
  )
}

test sm_x02_extra_burn_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      mint: close_tx().mint |> assets.add(policy, f.borrower_name(0), -1),
    },
  )
}

test sm_x02_value_left_at_the_script_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      outputs: [f.pay(loan_address(), assets.from_lovelace(2_000_000))],
    },
  )
}

test sm_x02_ec_11_new_lender_token_holder_passes() {
  let tx = close_tx()
  expect [position, _] = tx.inputs
  close(
    Transaction {
      ..tx,
      inputs: [
        position,
        wallet_input(
          5,
          third_key,
          assets.from_lovelace(2_000_000)
            |> assets.add(policy, f.lender_name(), 1),
        ),
      ],
    },
  )
}

// ## SM-X03: deregisters this position's stake script

test sm_x03_no_deregistration_fails() fail {
  close(Transaction { ..close_tx(), certificates: [] })
}

test sm_x03_deregistration_of_another_script_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      certificates: [
        deregister(#"00112233445566778899aabbccddeeff00112233445566778899aabb"),
      ],
    },
  )
}

test sm_x03_other_certificates_instead_fail() fail {
  close(
    Transaction {
      ..close_tx(),
      certificates: [delegate_pool(stake()), abstain(stake())],
    },
  )
}

// ## SM-X04: the whole value goes anywhere

test sm_x04_everything_to_a_third_address_passes() {
  close(
    Transaction {
      ..close_tx(),
      outputs: [f.pay(key_address(third_key), offer_value())],
    },
  )
}

// ## EC-10: a reward withdrawal and a Close in one transaction

test sm_x03_ec_10_withdraw_and_close_in_one_tx_passes() {
  close(
    Transaction {
      ..close_tx(),
      withdrawals: pairs.insert_by_ascending_key(
        [],
        Script(stake()),
        5_000_000,
        fn(_, _) { Equal },
      ),
    },
  )
}

// ## EC-13

test sm_x01_ec_13_close_ignores_paused_settings_passes() {
  close(
    Transaction {
      ..close_tx(),
      reference_inputs: [
        f.settings_input(
          types.ProtocolSettings { ..f.protocol_settings(), paused: True },
        ),
      ],
    },
  )
}

test sm_x03_ec_10_withdraw_and_close_without_deregistration_fails() fail {
  close(
    Transaction {
      ..close_tx(),
      certificates: [],
      withdrawals: [Pair(Script(stake()), 5_000_000)],
    },
  )
}
