//// oc/stake-withdraw: SM-S06 (lender withdraws), SM-S07 (anyone withdraws
//// to `rewards_to`), SM-S08 (treasury share), NP-13, NP-15 (withdraw part),
//// NP-17, EC-08 (tiny rewards), EC-09 (withdraw twice), EC-10 (withdraw at
//// Close), EC-11 (transferred lender token), EC-13 (pause).

use aiken/fuzz
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{NoDatum, Output, Transaction}
use stake/script.{treasury_minimum}
use stake/tests/fixtures.{
  active, active_with, ada_input, borrower_wallet, close_tx, ended, keeper_key,
  keeper_withdraw_tx, lender_wallet, offer, other_id, other_stake_hash,
  own_account, own_hash, payee_address, position_id, position_input,
  settings_input, settings_input_of, settings_nft, tagged, terms,
  treasury_address, wallet_input, withdraw, withdraw_tx,
} as f
use yieldloan/ids.{borrower_name, lender_name}
use yieldloan/types.{Asset, PositionDatum, ProtocolSettings}

const amount = 10_000_000

const share = 1_000_000

// SM-S06: `rewards_to = None`, the lender token present, the position read.

test sm_s06_the_lender_withdraws_with_the_treasury_share() {
  withdraw(withdraw_tx(amount))
}

test sm_s06_the_lender_withdraws_from_an_offer_or_an_ended_position() {
  and {
    withdraw(
      Transaction {
        ..withdraw_tx(amount),
        reference_inputs: [position_input(offer(0)), settings_input()],
      },
    ),
    withdraw(
      Transaction {
        ..withdraw_tx(amount),
        reference_inputs: [position_input(ended(0)), settings_input()],
      },
    ),
  }
}

test sm_s06_a_withdrawal_without_the_lender_token_fails() fail {
  withdraw(
    Transaction { ..withdraw_tx(amount), inputs: [ada_input(keeper_key)] },
  )
}

test np_15_sm_s06_the_borrower_cannot_withdraw() fail {
  withdraw(Transaction { ..withdraw_tx(amount), inputs: [borrower_wallet(0)] })
}

test sm_s06_a_referenced_lender_token_does_not_count() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      inputs: [ada_input(keeper_key)],
      reference_inputs: [
        position_input(active(0)),
        settings_input(),
        lender_wallet(),
      ],
    },
  )
}

test sm_s06_a_lender_token_of_another_position_fails() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      inputs: [wallet_input(f.lender_key, lender_name(other_id), 1)],
    },
  )
}

test sm_s06_a_withdrawal_without_the_position_fails() fail {
  withdraw(
    Transaction { ..withdraw_tx(amount), reference_inputs: [settings_input()] },
  )
}

// EC-11: the new holder of the lender token withdraws; the old one cannot.
test ec_11_a_new_holder_of_the_lender_token_withdraws() {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      inputs: [wallet_input(keeper_key, lender_name(position_id), 1)],
    },
  )
}

test ec_11_the_old_holder_of_the_lender_token_cannot_withdraw() fail {
  withdraw(
    Transaction { ..withdraw_tx(amount), inputs: [ada_input(f.lender_key)] },
  )
}

// SM-S07: `rewards_to = Some(a)`, anyone; `a` gets the rest, tagged.

test sm_s07_a_keeper_withdraws_to_rewards_to() {
  withdraw(keeper_withdraw_tx(amount))
}

test sm_s07_the_payee_share_may_be_split_over_tagged_outputs() {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        tagged(payee_address(), 4_000_000, position_id),
        tagged(payee_address(), 5_000_000, position_id),
      ],
    },
  )
}

test sm_s07_the_lender_withdrawing_must_pay_rewards_to_too() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      inputs: [lender_wallet()],
      outputs: [tagged(treasury_address(), share, own_hash)],
    },
  )
}

test sm_s07_the_payee_one_lovelace_short_fails() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        tagged(payee_address(), amount - share - 1, position_id),
      ],
    },
  )
}

test sm_s07_an_untagged_payee_output_fails() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        Output {
          address: payee_address(),
          value: assets.from_lovelace(amount),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    },
  )
}

test sm_s07_np_13_a_payee_output_tagged_for_another_position_fails() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        tagged(payee_address(), amount, other_id),
      ],
    },
  )
}

test sm_s07_paying_another_address_fails() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        tagged(f.key_address(keeper_key), amount, position_id),
      ],
    },
  )
}

// SM-S11 (external review 2, item 3): a payee or treasury output carries only
// ADA, as the loan's payouts do. Otherwise anyone withdrawing to `rewards_to`
// could attach foreign tokens to the payee's output.

fn with_token(o: Output) -> Output {
  Output { ..o, value: assets.add(o.value, #"c0ffee", "junk", 1) }
}

test sm_s11_review2_a_foreign_token_on_the_payee_output_fails() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        with_token(tagged(payee_address(), amount - share, position_id)),
      ],
    },
  )
}

test sm_s11_a_foreign_token_on_the_treasury_output_fails() fail {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        with_token(tagged(treasury_address(), share, own_hash)),
        tagged(payee_address(), amount - share, position_id),
      ],
    },
  )
}

test sm_s11_ada_only_payee_and_treasury_outputs_pass() {
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      outputs: [
        tagged(treasury_address(), share, own_hash),
        tagged(payee_address(), amount - share, position_id),
      ],
    },
  )
}

// SM-S08: the treasury share, tagged with the stake script hash.

test sm_s08_exactly_the_minimum_share_passes() {
  withdraw(withdraw_tx(12_345_678))
}

test np_17_sm_s08_a_withdrawal_without_the_treasury_share_fails() fail {
  withdraw(Transaction { ..withdraw_tx(amount), outputs: [] })
}

test sm_s08_a_share_one_lovelace_short_fails() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(12_345_678),
      outputs: [tagged(treasury_address(), 1_234_567, own_hash)],
    },
  )
}

test sm_s08_an_untagged_treasury_output_fails() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      outputs: [
        Output {
          address: treasury_address(),
          value: assets.from_lovelace(amount),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    },
  )
}

test sm_s08_a_treasury_output_at_another_address_fails() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      outputs: [tagged(f.key_address(keeper_key), share, own_hash)],
    },
  )
}

test sm_s08_fake_settings_without_the_nft_fail() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      reference_inputs: [
        position_input(active(0)),
        settings_input_of(
          Asset { ..settings_nft, policy_id: other_stake_hash },
          ProtocolSettings { ..f.protocol_settings(), treasury_share_bps: 0 },
        ),
      ],
      outputs: [],
    },
  )
}

test sm_s08_missing_settings_fail() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      reference_inputs: [position_input(active(0))],
    },
  )
}

test sm_s08_a_zero_share_needs_no_treasury_output() {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      reference_inputs: [
        position_input(active(0)),
        settings_input_of(
          settings_nft,
          ProtocolSettings { ..f.protocol_settings(), treasury_share_bps: 0 },
        ),
      ],
      outputs: [],
    },
  )
}

test sm_s08_the_share_follows_the_settings_rate() fail {
  // 20% asked, 10% paid.
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      reference_inputs: [
        position_input(active(0)),
        settings_input_of(
          settings_nft,
          ProtocolSettings {
            ..f.protocol_settings(),
            treasury_share_bps: 2_000,
          },
        ),
      ],
    },
  )
}

test prop_sm_s08_treasury_minimum_is_the_ceiling(
  (amount, rate) via fuzz.both(
    fuzz.int_between(0, 1_000_000_000_000),
    fuzz.int_between(0, 10_000),
  ),
) {
  let m = treasury_minimum(amount, rate)
  // m * 10_000 >= amount * rate > (m - 1) * 10_000
  m * 10_000 >= amount * rate && ( m - 1 ) * 10_000 < amount * rate
}

// NP-13: one output never counts for two withdrawals or a payout.

test np_13_two_withdrawals_sharing_one_treasury_output_fail() fail {
  // The output carries the other stake script's tag; this script's share
  // is missing.
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      withdrawals: [
        Pair(Script(other_stake_hash), amount),
        Pair(own_account(), amount),
      ],
      outputs: [tagged(treasury_address(), 2 * share, other_stake_hash)],
    },
  )
}

test np_13_two_withdrawals_each_with_its_own_tag_pass() {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      withdrawals: [
        Pair(Script(other_stake_hash), amount),
        Pair(own_account(), amount),
      ],
      outputs: [
        tagged(treasury_address(), share, other_stake_hash),
        tagged(treasury_address(), share, own_hash),
      ],
    },
  )
}

// A ClaimDefault with `proceeds_to = rewards_to = Some(a)` pays `a` the
// collateral tagged with the position id. Were a withdrawal allowed in the
// same tx, that output would count twice and the keeper would pocket the
// rewards. The position may only be spent by Close.
test np_13_a_withdrawal_next_to_a_claim_fails() fail {
  let t = terms(Some(payee_address()), Some(payee_address()))
  withdraw(
    Transaction {
      ..keeper_withdraw_tx(amount),
      inputs: [position_input(active_with(t, 0)), ada_input(keeper_key)],
      reference_inputs: [settings_input()],
      outputs: [
        tagged(treasury_address(), share, own_hash),
        tagged(payee_address(), 300_000_000, position_id),
      ],
    },
  )
}

test np_13_a_withdrawal_next_to_a_repay_fails() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      inputs: [position_input(active(0)), lender_wallet(), borrower_wallet(0)],
      reference_inputs: [settings_input()],
      mint: f.token(borrower_name(position_id, 0), -1),
    },
  )
}

// EC-08: tiny rewards. The on-chain minimum is ceil(10%); the SDK pays 1 ADA.

test ec_08_a_tiny_withdrawal_owes_one_lovelace() {
  and {
    withdraw(withdraw_tx(5)),
    withdraw(
      Transaction {
        ..withdraw_tx(5),
        outputs: [tagged(treasury_address(), 1_000_000, own_hash)],
      },
    ),
  }
}

test ec_08_a_tiny_withdrawal_without_its_share_fails() fail {
  withdraw(Transaction { ..withdraw_tx(5), outputs: [] })
}

// EC-09: the second withdrawal of an epoch withdraws 0 and owes nothing,
// but still needs the lender side.

test ec_09_a_zero_withdrawal_needs_no_treasury_output_or_settings() {
  withdraw(
    Transaction {
      ..withdraw_tx(0),
      reference_inputs: [position_input(active(0))],
      outputs: [],
    },
  )
}

test ec_09_a_zero_withdrawal_still_needs_the_lender_token() fail {
  withdraw(
    Transaction {
      ..withdraw_tx(0),
      inputs: [ada_input(keeper_key)],
      outputs: [],
    },
  )
}

// EC-10: a withdrawal and a Close in one tx.

fn close_and_withdraw(datum: PositionDatum) -> Transaction {
  Transaction {
    ..close_tx(datum),
    withdrawals: [Pair(own_account(), amount)],
    outputs: [tagged(treasury_address(), share, own_hash)],
  }
}

test ec_10_close_withdraws_with_the_share() {
  and {
    withdraw(close_and_withdraw(ended(0))),
    withdraw(close_and_withdraw(offer(0))),
  }
}

test ec_10_close_without_the_treasury_share_fails() fail {
  withdraw(Transaction { ..close_and_withdraw(ended(0)), outputs: [] })
}

test ec_10_spending_the_position_without_burning_the_state_token_fails() fail {
  withdraw(Transaction { ..close_and_withdraw(ended(0)), mint: assets.zero })
}

// EC-13: pause never blocks withdrawals.
test ec_13_a_withdrawal_passes_while_paused() {
  withdraw(
    Transaction {
      ..withdraw_tx(amount),
      reference_inputs: [
        position_input(active(0)),
        settings_input_of(
          settings_nft,
          ProtocolSettings { ..f.protocol_settings(), paused: True },
        ),
      ],
    },
  )
}

test stake_a_withdrawal_missing_from_the_withdrawals_fails() fail {
  withdraw(Transaction { ..withdraw_tx(amount), withdrawals: [] })
}
