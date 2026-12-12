//// Create offer (mint `MintPosition`) and `BurnPosition`. Spec: Transactions
//// 1 and Burning. One passing transaction, then one test per broken rule.

use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, Transaction}
use yieldloan/offer
use yieldloan/position
use yieldloan/tests/fixtures.{
  attacker_key, create_tx, name, nft, offer_output, policy, principal,
  protocol_settings, seed, settings_input, settings_input_with, settings_nft,
  terms,
} as f
use yieldloan/types.{Asset, LoanTerms, ProtocolSettings}

fn create(tx: Transaction) -> Bool {
  offer.create(settings_nft, seed, policy, tx)
}

fn with_terms(t: LoanTerms) -> Transaction {
  Transaction { ..create_tx(), outputs: [offer_output(t)] }
}

fn with_output(o: Output) -> Transaction {
  Transaction { ..create_tx(), outputs: [o] }
}

test create_offer_succeeds() {
  create(create_tx())
}

test create_offer_with_a_script_lender_and_script_stake_succeeds() {
  create(
    with_terms(
      LoanTerms {
        ..terms(),
        lender_address: address.from_script(
          #"9009900990099009900990099009900990099009900990099009900a",
        ),
        lender_stake: Script(
          #"9009900990099009900990099009900990099009900990099009900a",
        ),
      },
    ),
  )
}

// Seed and mint.

test create_offer_without_spending_the_seed_fails() fail {
  create(
    Transaction {
      ..create_tx(),
      inputs: [f.wallet_input(f.offer_ref, f.lender_key)],
    },
  )
}

test create_offer_minting_two_nfts_fails() fail {
  create(
    Transaction { ..create_tx(), mint: assets.from_asset(policy, name(), 2) },
  )
}

test create_offer_with_a_wrong_nft_name_fails() fail {
  let tx = create_tx()
  create(
    Transaction {
      ..tx,
      mint: nft("not-the-seed"),
      outputs: [
        Output {
          ..offer_output(terms()),
          value: assets.from_lovelace(f.reserve)
            |> assets.merge(nft("not-the-seed"))
            |> assets.add(
                principal.policy_id,
                principal.asset_name,
                100_000_000,
              ),
        },
      ],
    },
  )
}

test create_offer_with_extra_minting_under_the_policy_fails() fail {
  create(
    Transaction {
      ..create_tx(),
      mint: nft(name()) |> assets.merge(nft("extra")),
    },
  )
}

// The offer output.

test create_offer_with_no_output_at_the_script_fails() fail {
  create(
    with_output(
      Output { ..offer_output(terms()), address: f.key_address(attacker_key) },
    ),
  )
}

test create_offer_with_two_outputs_at_the_script_fails() fail {
  create(
    Transaction {
      ..create_tx(),
      outputs: [offer_output(terms()), offer_output(terms())],
    },
  )
}

test create_offer_with_a_foreign_token_in_the_output_fails() fail {
  let o = offer_output(terms())
  create(
    with_output(Output { ..o, value: assets.add(o.value, #"d057", "dust", 1) }),
  )
}

test create_offer_holding_less_principal_than_the_terms_fails() fail {
  let o = offer_output(terms())
  create(
    with_output(
      Output {
        ..o,
        value: assets.add(
          o.value,
          principal.policy_id,
          principal.asset_name,
          -1,
        ),
      },
    ),
  )
}

test create_offer_with_a_reference_script_fails() fail {
  create(
    with_output(
      Output { ..offer_output(terms()), reference_script: Some(policy) },
    ),
  )
}

test create_offer_with_an_active_datum_fails() fail {
  create(
    with_output(
      Output {
        ..offer_output(terms()),
        datum: InlineDatum(f.active_datum(terms())),
      },
    ),
  )
}

// Terms.

test create_offer_with_another_principal_asset_fails() fail {
  create(
    with_terms(
      LoanTerms {
        ..terms(),
        principal_asset: Asset { ..principal, asset_name: "FAKE" },
      },
    ),
  )
}

test create_offer_below_min_principal_fails() fail {
  create(with_terms(LoanTerms { ..terms(), principal_amount: 999_999 }))
}

// With min_principal at 0, only the "principal is positive" rule stands.
test create_offer_with_a_zero_principal_fails() fail {
  create(
    Transaction {
      ..with_terms(
        LoanTerms { ..terms(), principal_amount: 0, repay_amount: 0 },
      ),
      reference_inputs: [
        settings_input(
          ProtocolSettings { ..protocol_settings(), min_principal: 0 },
        ),
      ],
    },
  )
}

test create_offer_with_a_negative_principal_fails() fail {
  create(
    Transaction {
      ..with_terms(
        LoanTerms { ..terms(), principal_amount: -1, repay_amount: 0 },
      ),
      reference_inputs: [
        settings_input(
          ProtocolSettings { ..protocol_settings(), min_principal: 0 },
        ),
      ],
    },
  )
}

test create_offer_repaying_less_than_the_principal_fails() fail {
  create(with_terms(LoanTerms { ..terms(), repay_amount: 99_999_999 }))
}

test create_offer_repaying_exactly_the_principal_succeeds() {
  create(with_terms(LoanTerms { ..terms(), repay_amount: 100_000_000 }))
}

test create_offer_with_zero_collateral_fails() fail {
  create(with_terms(LoanTerms { ..terms(), collateral_lovelace: 0 }))
}

test create_offer_shorter_than_min_duration_fails() fail {
  create(with_terms(LoanTerms { ..terms(), duration_ms: 59_999 }))
}

test create_offer_longer_than_max_duration_fails() fail {
  create(with_terms(LoanTerms { ..terms(), duration_ms: 31_536_000_001 }))
}

test create_offer_with_an_unpayable_lender_address_fails() fail {
  create(
    with_terms(
      LoanTerms {
        ..terms(),
        lender_address: Address {
          payment_credential: VerificationKey(f.lender_key),
          stake_credential: Some(Inline(VerificationKey(#"0102"))),
        },
      },
    ),
  )
}

test create_offer_paying_the_lender_at_the_script_fails() fail {
  create(
    with_terms(LoanTerms { ..terms(), lender_address: f.script_address() }),
  )
}

test create_offer_with_a_short_lender_stake_fails() fail {
  create(
    with_terms(LoanTerms { ..terms(), lender_stake: VerificationKey(#"01") }),
  )
}

// Settings.

test create_offer_when_paused_fails() fail {
  create(
    Transaction {
      ..create_tx(),
      reference_inputs: [
        settings_input(ProtocolSettings { ..protocol_settings(), paused: True }),
      ],
    },
  )
}

test create_offer_without_settings_fails() fail {
  create(Transaction { ..create_tx(), reference_inputs: [] })
}

test create_offer_with_spoofed_settings_fails() fail {
  create(
    Transaction {
      ..create_tx(),
      reference_inputs: [
        settings_input_with(
          ProtocolSettings { ..protocol_settings(), min_principal: 1 },
          Asset { ..settings_nft, policy_id: attacker_key },
        ),
      ],
    },
  )
}

test create_offer_with_settings_spent_instead_of_referenced_fails() fail {
  let tx = create_tx()
  create(
    Transaction {
      ..tx,
      inputs: [settings_input(protocol_settings()), ..tx.inputs],
      reference_inputs: [],
    },
  )
}

// BurnPosition.

test burn_position_of_one_nft_succeeds() {
  position.only_burns(assets.from_asset(policy, name(), -1), policy)
}

test burn_position_of_two_nfts_succeeds() {
  position.only_burns(
    assets.from_asset(policy, "a", -1) |> assets.add(policy, "b", -1),
    policy,
  )
}

test burn_position_that_also_mints_fails() {
  !position.only_burns(
    assets.from_asset(policy, "a", -1) |> assets.add(policy, "b", 1),
    policy,
  )
}

test burn_position_burning_nothing_fails() {
  !position.only_burns(assets.from_asset(#"0123", "a", -1), policy)
}
