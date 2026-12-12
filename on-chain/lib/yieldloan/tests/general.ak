//// oc/general: rules every action shares, checklist SM-G01, SM-G02, SM-G04,
//// SM-G05, SM-G06, NP-13, EC-13.

use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{
  DatumHash, Input, NoDatum, Output, OutputReference, Transaction,
}
use yieldloan/ids
use yieldloan/tests/fixtures.{
  active_datum, close_tx, create_tx, id, mint_create, offer_address, offer_datum,
  offer_value, payee, policy, position_input, position_ref, principal,
  principal_amount, repay_tx_for, settings_input, spend, take_tx, template,
  terms,
} as f
use yieldloan/types.{
  ClaimDefault, Close, LoanTerms, Nothing, PositionDatum, ProtocolSettings,
  Repay, StakeTemplate, Take,
}

fn take(tx: Transaction) -> Bool {
  spend(offer_datum(terms(), 0), Take, tx)
}

/// Take whose spent position input is `input` (at `position_ref`).
fn take_spending(input: Input) -> Bool {
  let tx = take_tx()
  expect [_, wallet] = tx.inputs
  take(Transaction { ..tx, inputs: [input, wallet] })
}

// ## SM-G01: a transaction spends at most one position (NP-13)

fn other_position() -> Input {
  let other = ids.position_id(OutputReference { ..f.seed, output_index: 9 })
  Input {
    output_reference: OutputReference { ..position_ref, output_index: 1 },
    output: f.output(
      offer_address(),
      assets.from_lovelace(f.reserve)
        |> assets.add(policy, ids.state_name(other), 1)
        |> assets.add(
            principal.policy_id,
            principal.asset_name,
            principal_amount,
          ),
      offer_datum(terms(), 0),
    ),
  }
}

test sm_g01_one_position_passes() {
  take(take_tx())
}

test sm_g01_np_13_two_positions_in_one_tx_fail() fail {
  let tx = take_tx()
  take(Transaction { ..tx, inputs: [other_position(), ..tx.inputs] })
}

test sm_g01_position_and_a_stray_script_input_fail() fail {
  let tx = take_tx()
  let stray = Input {
    output_reference: OutputReference { ..position_ref, output_index: 2 },
    output: f.pay(offer_address(), assets.from_lovelace(5_000_000)),
  }
  take(Transaction { ..tx, inputs: [stray, ..tx.inputs] })
}

// NP-13: a payout tagged for another position never counts.
test sm_g01_np_13_payout_tagged_for_another_position_fails() fail {
  let t = LoanTerms { ..terms(), proceeds_to: Some(payee()) }
  let other = ids.position_id(OutputReference { ..f.seed, output_index: 9 })
  spend(
    active_datum(t, 0),
    Repay,
    repay_tx_for(
      t,
      [
        f.output(
          f.loan_address(),
          f.reserve_value(),
          f.ended_datum(t, 0, Nothing),
        ),
        Output {
          address: payee(),
          value: assets.from_lovelace(2_000_000)
            |> assets.add(
                principal.policy_id,
                principal.asset_name,
                principal_amount,
              ),
          datum: transaction.InlineDatum(other),
          reference_script: None,
        },
      ],
    ),
  )
}

test sm_g01_np_13_payout_tagged_for_this_position_passes() {
  let t = LoanTerms { ..terms(), proceeds_to: Some(payee()) }
  spend(
    active_datum(t, 0),
    Repay,
    repay_tx_for(
      t,
      [
        f.output(
          f.loan_address(),
          f.reserve_value(),
          f.ended_datum(t, 0, Nothing),
        ),
        f.tagged(
          payee(),
          assets.from_lovelace(2_000_000)
            |> assets.add(
                principal.policy_id,
                principal.asset_name,
                principal_amount,
              ),
        ),
      ],
    ),
  )
}

// ## SM-G02: the spent input holds exactly one state token

test sm_g02_stray_utxo_at_the_script_fails() fail {
  take_spending(
    position_input(
      f.output(
        offer_address(),
        assets.from_lovelace(f.reserve)
          |> assets.add(
              principal.policy_id,
              principal.asset_name,
              principal_amount,
            ),
        offer_datum(terms(), 0),
      ),
    ),
  )
}

test sm_g02_lender_token_instead_of_state_fails() fail {
  take_spending(
    position_input(
      f.output(
        offer_address(),
        assets.from_lovelace(f.reserve)
          |> assets.add(policy, f.lender_name(), 1)
          |> assets.add(
              principal.policy_id,
              principal.asset_name,
              principal_amount,
            ),
        offer_datum(terms(), 0),
      ),
    ),
  )
}

test sm_g02_two_state_tokens_fail() fail {
  take_spending(
    position_input(
      f.output(
        offer_address(),
        offer_value() |> assets.add(policy, f.state_name(), 1),
        offer_datum(terms(), 0),
      ),
    ),
  )
}

test sm_g02_state_token_plus_another_policy_token_fails() fail {
  take_spending(
    position_input(
      f.output(
        offer_address(),
        offer_value() |> assets.add(policy, f.borrower_name(0), 1),
        offer_datum(terms(), 0),
      ),
    ),
  )
}

test sm_g02_short_state_name_fails() fail {
  take_spending(
    position_input(
      f.output(
        offer_address(),
        assets.from_lovelace(f.reserve)
          |> assets.add(policy, #"00", 1)
          |> assets.add(
              principal.policy_id,
              principal.asset_name,
              principal_amount,
            ),
        offer_datum(terms(), 0),
      ),
    ),
  )
}

test sm_g02_input_at_a_key_address_fails() fail {
  take_spending(
    position_input(
      f.output(
        f.key_address(f.lender_key),
        offer_value(),
        offer_datum(terms(), 0),
      ),
    ),
  )
}

test sm_g02_own_input_missing_fails() fail {
  let tx = take_tx()
  expect [_, wallet] = tx.inputs
  take(Transaction { ..tx, inputs: [wallet] })
}

// ## SM-G04: an inline PositionDatum

test sm_g04_no_datum_fails() fail {
  f.spend_without_datum(Take, take_tx())
}

test sm_g04_datum_hash_on_the_input_fails() fail {
  take_spending(
    position_input(
      Output {
        ..f.output(offer_address(), offer_value(), offer_datum(terms(), 0)),
        datum: DatumHash(#"00"),
      },
    ),
  )
}

test sm_g04_no_datum_on_the_input_fails() fail {
  take_spending(
    position_input(
      Output {
        ..f.output(offer_address(), offer_value(), offer_datum(terms(), 0)),
        datum: NoDatum,
      },
    ),
  )
}

/// The validator's datum parameter is typed: a malformed datum is refused
/// before any rule runs, by this same cast.
test sm_g04_malformed_datum_fails() fail {
  let malformed: Data = (1, #"00")
  expect _: PositionDatum = malformed
  True
}

test sm_g04_well_formed_datum_casts_passes() {
  let data: Data = offer_datum(terms(), 0)
  expect _: PositionDatum = data
  True
}

// ## SM-G05: pause blocks only Create and Take (EC-13)

fn paused() -> ProtocolSettings {
  ProtocolSettings { ..f.protocol_settings(), paused: True }
}

test sm_g05_ec_13_pause_blocks_create_fails() fail {
  mint_create(
    Transaction { ..create_tx(), reference_inputs: [settings_input(paused())] },
  )
}

test sm_g05_ec_13_pause_does_not_block_close_passes() {
  spend(
    offer_datum(terms(), 0),
    Close,
    Transaction { ..close_tx(), reference_inputs: [settings_input(paused())] },
  )
}

// ## SM-G06: identifiers match the SDK byte for byte (shared vectors)
//
// seed.transaction_id = 000102...1f (32 bytes); cbor(seed) =
// d8799f 5820 <transaction_id> <index> ff. Expected values computed outside
// Aiken (Python hashlib.blake2b, digest_size 28).

const vector_tx_id =
  #"000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"

fn vector_id(index: Int) -> ByteArray {
  ids.position_id(
    OutputReference { transaction_id: vector_tx_id, output_index: index },
  )
}

test sm_g06_position_id_vectors() {
  and {
    vector_id(0) == #"f74c9ddfe89065567629261a1176f75250eb125a9bceaa8bc0d0e7b8",
    vector_id(1) == #"a9740a9740ad47b490267e9867cca4eecf95597658a1080336bc129a",
    vector_id(24) == #"f70c06b306a468b732330be2694f7cc6a7bfb5adf8499d2f2508a797",
  }
}

test sm_g06_state_and_lender_name_vectors() {
  and {
    ids.state_name(vector_id(0)) == #"00f74c9ddfe89065567629261a1176f75250eb125a9bceaa8bc0d0e7b8",
    ids.lender_name(vector_id(0)) == #"01f74c9ddfe89065567629261a1176f75250eb125a9bceaa8bc0d0e7b8",
  }
}

test sm_g06_borrower_name_vectors() {
  let pid = vector_id(0)
  and {
    ids.borrower_name(pid, 0) == #"025be931efb94c182996d12ee675676023b8b3f703567f4e732fea495b",
    ids.borrower_name(pid, 1) == #"02ca80eb1c58e13e9f4641a909fb7d6803f47dc8bd85e0bb42c1a4251f",
    ids.borrower_name(pid, 23) == #"02c6009b088c589236ca879b049327e06150dff9aee80709194c6bdd3f",
    ids.borrower_name(pid, 24) == #"02ad525329f350f3b1ae4b9bf41f0ba9a766731eca218871a7f956d634",
    ids.borrower_name(pid, 255) == #"0229392ddba143ee8a1c866be66550272060f8041682e9821f450ab1cd",
    ids.borrower_name(pid, 256) == #"02669d50beea3f1dae6d92ba4ca7ef465bb2c975c2312fc7df5b7fa808",
  }
}

test sm_g06_wrong_vector_fails() fail {
  ids.borrower_name(vector_id(0), 0) == ids.borrower_name(vector_id(0), 1)
}

test sm_g06_stake_hash_of_the_fixture_template() {
  ids.stake_hash(template, policy, vector_id(0)) == #"8e026bdffb524f7606327b69f6c54909899f1c26d0c43c81f6a463ad"
}

/// The template cut from the v1-freeze stub `stake.stake.publish` (Settings
/// NFT 5e..5e / "settings", sentinels ab..ab and cd..cd, outer CBOR header
/// stripped, docs/v1/INTERFACES.md 1.4), hashed on-chain, equals MeshJS
/// `resolveScriptHash(applyParamsToScript(code, [sp, sn, lp, pid]), "V3")`.
/// The bytes change when the stake script changes; the formula does not.
test sm_g06_stake_hash_matches_meshjs() {
  let stub = StakeTemplate {
    prefix: #"035901410101003333222229800aba2aba1aab9faab9eaab9dab9a9bae0059bae0049bae0039bae002488888888896600264646530013009375400322325980099b87480000062b3001300d37540070028b201c8acc004cdc3a400400315980098069baa00380145900e45900b2016300b3754005300c003980600124444b30013370e900300244c8cc88cc01801058dd698088009808980900098071baa0058acc004cdc3a400800913233004002163010300e375400b1640308060601660180026016002600e6ea802e29344d959005130011e581c5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e004c01094873657474696e6773004c011e581c",
    middle: #"004c011e581c",
    suffix: #"0001",
  }
  ids.stake_hash(
    stub,
    #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0",
    #"0123456789abcdef0123456789abcdef0123456789abcdef01234567",
  ) == #"60a5b155b5e0e7b2b9755cd8a9f7cafeb6d7d6c6340933f870f02b75"
}

test sm_g06_stake_hash_differs_per_position() {
  ids.stake_hash(template, policy, vector_id(0)) != ids.stake_hash(
    template,
    policy,
    vector_id(1),
  )
}

test sm_g06_fixture_id_is_the_seed_id() {
  id() == ids.position_id(f.seed)
}

// ## NP-13: a tagged payout never shares a transaction with a reward
// withdrawal of the same position (both are tagged with the position id, so
// one output could count for both and the rewards be skimmed).

fn withdrawing(tx: Transaction) -> Transaction {
  Transaction { ..tx, withdrawals: [Pair(Script(f.stake()), 7_000_000)] }
}

fn claim_payout_tx() -> Transaction {
  let t = LoanTerms { ..terms(), proceeds_to: Some(payee()) }
  Transaction {
    ..f.claim_tx(),
    inputs: [f.active_input(t, 0)],
    outputs: [
      f.output(
        f.loan_address(),
        f.reserve_value(),
        f.ended_datum(t, 0, Nothing),
      ),
      f.tagged(payee(), assets.from_lovelace(f.collateral)),
    ],
  }
}

fn claim_payout(tx: Transaction) -> Bool {
  spend(
    active_datum(LoanTerms { ..terms(), proceeds_to: Some(payee()) }, 0),
    ClaimDefault,
    tx,
  )
}

test np_13_claim_payout_alone_passes() {
  claim_payout(claim_payout_tx())
}

test np_13_claim_payout_beside_a_withdrawal_fails() fail {
  claim_payout(withdrawing(claim_payout_tx()))
}

test np_13_claim_without_payout_beside_a_withdrawal_passes() {
  spend(active_datum(terms(), 0), ClaimDefault, withdrawing(f.claim_tx()))
}

fn repay_payout_tx() -> Transaction {
  let t = LoanTerms { ..terms(), proceeds_to: Some(payee()) }
  repay_tx_for(
    t,
    [
      f.output(
        f.loan_address(),
        f.reserve_value(),
        f.ended_datum(t, 0, Nothing),
      ),
      f.tagged(
        payee(),
        assets.from_lovelace(2_000_000)
          |> assets.add(
              principal.policy_id,
              principal.asset_name,
              principal_amount,
            ),
      ),
    ],
  )
}

test np_13_repay_payout_beside_a_withdrawal_fails() fail {
  spend(
    active_datum(LoanTerms { ..terms(), proceeds_to: Some(payee()) }, 0),
    Repay,
    withdrawing(repay_payout_tx()),
  )
}

test np_13_repay_without_payout_beside_a_withdrawal_passes() {
  spend(active_datum(terms(), 0), Repay, withdrawing(f.repay_tx()))
}

fn fee_take_tx() -> Transaction {
  let tx = take_tx()
  Transaction {
    ..tx,
    reference_inputs: [
      settings_input(
        ProtocolSettings { ..f.protocol_settings(), fee_fixed_ppm: 10_000 },
      ),
      f.price_input(f.price()),
    ],
    outputs: [
      f.tagged(
        f.treasury_address(),
        assets.from_lovelace(2_000_000)
          |> assets.add(principal.policy_id, principal.asset_name, 1_000_000),
      ),
      ..tx.outputs
    ],
  }
}

test np_13_take_with_fee_alone_passes() {
  take(fee_take_tx())
}

test np_13_take_with_fee_beside_a_withdrawal_fails() fail {
  take(withdrawing(fee_take_tx()))
}

test sm_g02_input_with_exactly_one_state_token_passes() {
  take(take_tx())
}
