//// oc/stake-register: SM-S01 (registration) and SM-S10 (every other
//// certificate kind), plus the redeemer split of the two handlers.

use cardano/address.{Script, VerificationKey}
use cardano/assets
use cardano/certificate.{
  AlwaysAbstain, AuthorizeConstitutionalCommitteeProxy, DelegateBlockProduction,
  DelegateBoth, DelegateVote, RegisterAndDelegateCredential,
  RegisterDelegateRepresentative, RegisterStakePool,
  RetireFromConstitutionalCommittee, RetireStakePool,
  UnregisterDelegateRepresentative, UpdateDelegateRepresentative,
}
use cardano/transaction.{Transaction}
use stake/script
use stake/tests/fixtures.{
  create_tx, lender_wallet, other_id, own_account, own_hash, params, pool,
  position_id, publish, register, token,
} as f
use yieldloan/ids.{borrower_name, lender_name, state_name}
use yieldloan/types.{Certify, Withdraw}

// SM-S01 passes: Create mints the lender token and registers.

test sm_s01_create_registers_with_the_lender_token_minted() {
  publish(register(), create_tx())
}

test sm_s01_register_and_delegate_to_a_pool_in_one_certificate() {
  publish(
    RegisterAndDelegateCredential {
      credential: own_account(),
      delegate: DelegateBlockProduction { stake_pool: pool },
      deposit: 2_000_000,
    },
    create_tx(),
  )
}

// SM-S01 fails.

test sm_s01_register_without_the_lender_token_fails() fail {
  publish(register(), Transaction { ..create_tx(), mint: assets.zero })
}

test sm_s01_register_with_a_lender_token_of_another_position_fails() fail {
  publish(
    register(),
    Transaction { ..create_tx(), mint: token(lender_name(other_id), 1) },
  )
}

test sm_s01_register_with_the_borrower_token_instead_fails() fail {
  publish(
    register(),
    Transaction {
      ..create_tx(),
      mint: token(state_name(position_id), 1)
        |> assets.merge(token(borrower_name(position_id, 0), 1)),
    },
  )
}

// After Close the lender token is gone for good; while the position lives
// it is held, never minted again, so the credential can never be
// re-registered by its holder.
test sm_s01_register_with_the_lender_token_only_held_fails() fail {
  publish(
    register(),
    Transaction { ..create_tx(), inputs: [lender_wallet()], mint: assets.zero },
  )
}

test sm_s01_register_with_two_lender_tokens_minted_fails() fail {
  publish(
    register(),
    Transaction { ..create_tx(), mint: token(lender_name(position_id), 2) },
  )
}

// SM-S10: every other certificate kind is refused, even with every token
// present (Create mints the lender token; the borrower wallet is added).

fn everything() -> Transaction {
  Transaction {
    ..create_tx(),
    inputs: [lender_wallet(), f.borrower_wallet(0)],
    reference_inputs: [f.position_input(f.active(0))],
  }
}

test sm_s10_a_vote_carrying_registration_fails() fail {
  publish(
    RegisterAndDelegateCredential {
      credential: own_account(),
      delegate: DelegateVote { delegate_representative: AlwaysAbstain },
      deposit: 2_000_000,
    },
    everything(),
  )
}

test sm_s10_a_registration_with_pool_and_vote_fails() fail {
  publish(
    RegisterAndDelegateCredential {
      credential: own_account(),
      delegate: DelegateBoth {
        stake_pool: pool,
        delegate_representative: AlwaysAbstain,
      },
      deposit: 2_000_000,
    },
    everything(),
  )
}

test sm_s10_pool_registration_fails() fail {
  publish(RegisterStakePool { stake_pool: pool, vrf: pool }, everything())
}

test sm_s10_pool_retirement_fails() fail {
  publish(RetireStakePool { stake_pool: pool, at_epoch: 10 }, everything())
}

test sm_s10_drep_registration_fails() fail {
  publish(
    RegisterDelegateRepresentative {
      delegate_representative: Script(own_hash),
      deposit: 500_000_000,
    },
    everything(),
  )
}

test sm_s10_drep_update_fails() fail {
  publish(
    UpdateDelegateRepresentative { delegate_representative: Script(own_hash) },
    everything(),
  )
}

test sm_s10_drep_retirement_fails() fail {
  publish(
    UnregisterDelegateRepresentative {
      delegate_representative: Script(own_hash),
      refund: 500_000_000,
    },
    everything(),
  )
}

test sm_s10_committee_hot_key_fails() fail {
  publish(
    AuthorizeConstitutionalCommitteeProxy {
      constitutional_committee_member: Script(own_hash),
      proxy: VerificationKey(f.lender_key),
    },
    everything(),
  )
}

test sm_s10_committee_resignation_fails() fail {
  publish(
    RetireFromConstitutionalCommittee {
      constitutional_committee_member: Script(own_hash),
    },
    everything(),
  )
}

// The redeemer names the handler.

test stake_publish_with_the_withdraw_redeemer_fails() fail {
  script.publish(params(), Withdraw, register(), create_tx())
}

test stake_withdraw_with_the_certify_redeemer_fails() fail {
  script.withdraw(params(), Certify, own_account(), f.withdraw_tx(10_000_000))
}
