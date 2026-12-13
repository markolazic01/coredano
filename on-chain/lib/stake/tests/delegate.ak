//// oc/stake-delegate: SM-S02 (pool), SM-S03 (vote), SM-S04 (abstain at
//// Repay), SM-S05 (combined certificate), NP-14 and NP-15 (pool part),
//// EC-11 (a transferred lender token), EC-13 (pause never blocks).

use cardano/assets
use cardano/certificate.{
  AlwaysAbstain, AlwaysNoConfidence, Certificate, DelegateBoth,
  DelegateCredential,
}
use cardano/transaction.{Input, Transaction}
use stake/tests/fixtures.{
  active, borrower_key, borrower_wallet, create_tx, drep, ended, key_address,
  lender_wallet, offer, other_id, own_account, pool, pool_change_tx,
  position_input, position_output, position_output_of, publish, repay_tx,
  take_tx, to_pool, token, vote, vote_change_tx, wallet_input,
} as f
use yieldloan/ids.{borrower_name, lender_name}
use yieldloan/types.{ProtocolSettings}

fn both(d: certificate.DelegateRepresentative) -> Certificate {
  DelegateCredential {
    credential: own_account(),
    delegate: DelegateBoth { stake_pool: pool, delegate_representative: d },
  }
}

// SM-S02 pool delegation: the lender token present (input or minted).

test sm_s02_the_lender_changes_the_pool() {
  publish(to_pool(), pool_change_tx())
}

test sm_s02_create_delegates_to_a_pool_with_the_lender_token_minted() {
  publish(to_pool(), create_tx())
}

test sm_s02_control_a_tx_with_every_token_allows_a_pool_change() {
  publish(
    to_pool(),
    Transaction {
      ..create_tx(),
      inputs: [lender_wallet(), borrower_wallet(0)],
      reference_inputs: [position_input(active(0))],
    },
  )
}

test np_15_sm_s02_the_borrower_cannot_change_the_pool() fail {
  publish(
    to_pool(),
    Transaction { ..pool_change_tx(), inputs: [borrower_wallet(0)] },
  )
}

test sm_s02_a_pool_change_without_any_token_fails() fail {
  publish(
    to_pool(),
    Transaction { ..pool_change_tx(), inputs: [f.ada_input(f.keeper_key)] },
  )
}

test sm_s02_a_referenced_lender_token_does_not_count() fail {
  publish(
    to_pool(),
    Transaction {
      ..pool_change_tx(),
      inputs: [f.ada_input(f.keeper_key)],
      reference_inputs: [lender_wallet()],
    },
  )
}

test sm_s02_a_lender_token_of_another_position_fails() fail {
  publish(
    to_pool(),
    Transaction {
      ..pool_change_tx(),
      inputs: [wallet_input(f.lender_key, lender_name(other_id), 1)],
    },
  )
}

// EC-11: whoever holds the lender token is the lender side.
test ec_11_a_new_holder_of_the_lender_token_changes_the_pool() {
  publish(
    to_pool(),
    Transaction {
      ..pool_change_tx(),
      inputs: [wallet_input(f.keeper_key, lender_name(f.position_id), 1)],
    },
  )
}

// SM-S03 vote delegation: the current borrower token present, the cycle read
// from the Active datum in the outputs (Take) or reference inputs (later).

test sm_s03_take_delegates_the_vote_in_the_same_tx() {
  publish(vote(drep()), take_tx(0))
}

test sm_s03_take_of_a_later_cycle_delegates_the_vote() {
  publish(vote(drep()), take_tx(3))
}

test sm_s03_the_borrower_changes_the_vote_later() {
  publish(vote(drep()), vote_change_tx(0))
}

test sm_s03_the_borrower_votes_no_confidence_or_abstains() {
  and {
    publish(vote(AlwaysNoConfidence), vote_change_tx(2)),
    publish(vote(AlwaysAbstain), vote_change_tx(2)),
  }
}

test np_14_sm_s03_the_lender_cannot_change_the_vote() fail {
  publish(
    vote(drep()),
    Transaction { ..vote_change_tx(0), inputs: [lender_wallet()] },
  )
}

test np_14_sm_s03_the_lender_cannot_vote_at_create() fail {
  publish(vote(drep()), create_tx())
}

test sm_s03_an_earlier_cycles_borrower_token_cannot_vote() fail {
  publish(
    vote(drep()),
    Transaction { ..vote_change_tx(1), inputs: [borrower_wallet(0)] },
  )
}

test sm_s03_a_vote_without_the_active_position_fails() fail {
  publish(
    vote(drep()),
    Transaction { ..vote_change_tx(0), reference_inputs: [] },
  )
}

test sm_s03_a_vote_on_an_offer_fails() fail {
  publish(
    vote(drep()),
    Transaction {
      ..vote_change_tx(0),
      reference_inputs: [position_input(offer(0))],
    },
  )
}

test sm_s03_a_vote_on_an_ended_position_fails() fail {
  publish(
    vote(drep()),
    Transaction {
      ..vote_change_tx(0),
      reference_inputs: [position_input(ended(0))],
    },
  )
}

test sm_s03_another_positions_active_datum_does_not_count() fail {
  publish(
    vote(drep()),
    Transaction {
      ..vote_change_tx(0),
      reference_inputs: [
        Input {
          output_reference: f.ref(0),
          output: position_output_of(other_id, active(0), f.staked_address()),
        },
      ],
    },
  )
}

// The state token is only authentic at the loan script.
test sm_s03_an_active_datum_away_from_the_loan_script_does_not_count() fail {
  publish(
    vote(drep()),
    Transaction {
      ..vote_change_tx(0),
      reference_inputs: [
        Input {
          output_reference: f.ref(0),
          output: position_output_of(
            f.position_id,
            active(0),
            key_address(borrower_key),
          ),
        },
      ],
    },
  )
}

test sm_s03_a_referenced_borrower_token_does_not_count() fail {
  publish(
    vote(drep()),
    Transaction {
      ..vote_change_tx(0),
      inputs: [f.ada_input(f.keeper_key)],
      reference_inputs: [position_input(active(0)), borrower_wallet(0)],
    },
  )
}

test sm_s03_take_without_minting_the_borrower_token_fails() fail {
  publish(vote(drep()), Transaction { ..take_tx(0), mint: assets.zero })
}

// EC-11: whoever holds the borrower token is the borrower side.
test ec_11_a_new_holder_of_the_borrower_token_changes_the_vote() {
  publish(
    vote(drep()),
    Transaction {
      ..vote_change_tx(0),
      inputs: [wallet_input(f.keeper_key, borrower_name(f.position_id, 0), 1)],
    },
  )
}

// SM-S04: Repay resets the vote to AlwaysAbstain while it burns the borrower
// token of the spent Active's cycle.

test sm_s04_repay_resets_the_vote_to_abstain() {
  publish(vote(AlwaysAbstain), repay_tx(0))
}

test sm_s04_repay_of_a_later_cycle_resets_the_vote() {
  publish(vote(AlwaysAbstain), repay_tx(4))
}

// A keeper or the lender cannot reset the vote without a Repay.
test sm_s04_abstain_without_a_burn_by_a_non_holder_fails() fail {
  publish(
    vote(AlwaysAbstain),
    Transaction { ..vote_change_tx(0), inputs: [lender_wallet()] },
  )
}

test sm_s04_a_burn_with_a_vote_to_a_drep_fails() fail {
  publish(vote(drep()), repay_tx(0))
}

test sm_s04_a_burn_with_no_confidence_fails() fail {
  publish(vote(AlwaysNoConfidence), repay_tx(0))
}

test sm_s04_burning_another_cycles_borrower_token_fails() fail {
  publish(
    vote(AlwaysAbstain),
    Transaction {
      ..repay_tx(1),
      mint: token(borrower_name(f.position_id, 0), -1),
    },
  )
}

test sm_s04_abstain_with_a_burn_but_no_spent_position_fails() fail {
  publish(
    vote(AlwaysAbstain),
    Transaction { ..repay_tx(0), inputs: [borrower_wallet(0)], outputs: [] },
  )
}

// SM-S05: a combined pool + vote certificate needs both sides.

fn both_sides() -> Transaction {
  Transaction {
    ..vote_change_tx(0),
    inputs: [lender_wallet(), borrower_wallet(0)],
  }
}

test sm_s05_a_combined_certificate_with_both_sides_passes() {
  publish(both(drep()), both_sides())
}

test sm_s05_a_combined_certificate_at_repay_with_the_lender_passes() {
  publish(
    both(AlwaysAbstain),
    Transaction {
      ..repay_tx(0),
      inputs: [position_input(active(0)), borrower_wallet(0), lender_wallet()],
    },
  )
}

test sm_s05_a_combined_certificate_with_only_the_lender_fails() fail {
  publish(
    both(drep()),
    Transaction { ..both_sides(), inputs: [lender_wallet()] },
  )
}

test sm_s05_a_combined_certificate_with_only_the_borrower_fails() fail {
  publish(
    both(drep()),
    Transaction { ..both_sides(), inputs: [borrower_wallet(0)] },
  )
}

// EC-13: a paused protocol never blocks pool or vote changes; the
// certificate rules do not read Settings at all.
fn paused_settings() -> Input {
  f.settings_input_of(
    f.settings_nft,
    ProtocolSettings { ..f.protocol_settings(), paused: True },
  )
}

test ec_13_pool_and_vote_changes_pass_while_paused() {
  and {
    publish(
      to_pool(),
      Transaction { ..pool_change_tx(), reference_inputs: [paused_settings()] },
    ),
    publish(
      vote(drep()),
      Transaction {
        ..vote_change_tx(0),
        reference_inputs: [paused_settings(), position_input(active(0))],
      },
    ),
  }
}

// The account is the ledger's business: only this script's own certificates
// reach its publish handler. A second position's state token in the same
// tx changes nothing.
test sm_s03_a_second_position_in_the_outputs_is_ignored() {
  publish(
    vote(drep()),
    Transaction {
      ..take_tx(0),
      outputs: [
        position_output_of(other_id, active(9), f.staked_address()),
        position_output(active(0)),
      ],
    },
  )
}
