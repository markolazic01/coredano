//// oc/price: SM-PR01 (the admissible price record) and SM-PR02 (propose and
//// apply need the admin; apply waits for `next_apply`), through the same
//// functions `validators/price.ak` calls.

use aiken/interval
use cardano/address.{Address, Script}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/settings/types.{
  Apply, Burn, Close, Mint, Propose, SettingsDatum,
} as library
use price/record.{is_price_record}
use yieldloan/types.{PriceRecord}

const price_policy = #"9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e"

const token_name = "price"

const admin_hash = #"ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01"

const apply_delay_ms = 60_000

const seed =
  OutputReference {
    transaction_id: #"5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed",
    output_index: 0,
  }

const price_ref =
  OutputReference {
    transaction_id: #"9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e",
    output_index: 0,
  }

fn admin() -> address.Credential {
  Script(admin_hash)
}

fn price_address() -> Address {
  address.from_script(price_policy)
}

/// 1 ADA = 0.45 tUSDC (6 decimals), observed at t = 1_000_000.
fn current() -> PriceRecord {
  PriceRecord { num: 450_000, den: 1, as_of: 1_000_000 }
}

fn next() -> PriceRecord {
  PriceRecord { num: 452_500, den: 1, as_of: 1_300_000 }
}

fn price_output(datum: SettingsDatum) -> Output {
  Output {
    address: price_address(),
    value: assets.from_lovelace(2_000_000)
      |> assets.add(price_policy, token_name, 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn settled() -> SettingsDatum {
  SettingsDatum { current: current(), next: None, next_apply: None }
}

fn pending(at: Int) -> SettingsDatum {
  let proposed: Data = next()
  SettingsDatum {
    current: current(),
    next: Some(proposed),
    next_apply: Some(at),
  }
}

fn admin_withdrawal() -> Pairs<address.Credential, Int> {
  [Pair(admin(), 0)]
}

/// Launch: the seed spent, one NFT minted to the price script, a valid
/// record, the admin approving.
fn mint_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: seed,
        output: Output {
          address: address.from_verification_key(admin_hash),
          value: assets.from_lovelace(10_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
    outputs: [price_output(settled())],
    mint: assets.from_asset(price_policy, token_name, 1),
    withdrawals: admin_withdrawal(),
  }
}

/// Propose at upper bound 1_400_000: next_apply must be >= 1_460_000.
fn propose_tx(at: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input { output_reference: price_ref, output: price_output(settled()) },
    ],
    outputs: [price_output(pending(at))],
    withdrawals: admin_withdrawal(),
    validity_range: interval.between(1_300_000, 1_400_000),
  }
}

/// Apply with lower bound `lower` of a proposal due at 1_460_000.
fn apply_tx(lower: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: price_ref,
        output: price_output(pending(1_460_000)),
      },
    ],
    outputs: [
      price_output(
        SettingsDatum { current: next(), next: None, next_apply: None },
      ),
    ],
    withdrawals: admin_withdrawal(),
    validity_range: interval.between(lower, lower + 100_000),
  }
}

fn mint(self: Transaction) -> Bool {
  record.mint(seed, admin(), token_name, Mint { out_ix: 0 }, price_policy, self)
}

fn propose(self: Transaction) -> Bool {
  record.spend(
    admin(),
    apply_delay_ms,
    Some(settled()),
    Propose { out_ix: 0 },
    price_ref,
    self,
  )
}

fn apply(self: Transaction) -> Bool {
  record.spend(
    admin(),
    apply_delay_ms,
    Some(pending(1_460_000)),
    Apply { out_ix: 0 },
    price_ref,
    self,
  )
}

fn as_data(r: PriceRecord) -> Data {
  let data: Data = r
  data
}

fn admits(r: PriceRecord) -> Bool {
  let data: Data = r
  is_price_record(data)
}

// SM-PR01: the admissible value.

test sm_pr01_a_positive_price_is_admissible() {
  and {
    admits(current()),
    admits(PriceRecord { num: 1, den: 3, as_of: 0 }),
  }
}

test sm_pr01_a_zero_or_negative_numerator_is_rejected() {
  and {
    !admits(PriceRecord { ..current(), num: 0 }),
    !admits(PriceRecord { ..current(), num: -1 }),
  }
}

test sm_pr01_a_zero_or_negative_denominator_is_rejected() {
  and {
    !admits(PriceRecord { ..current(), den: 0 }),
    !admits(PriceRecord { ..current(), den: -1 }),
  }
}

test sm_pr01_a_negative_time_is_rejected() {
  !admits(PriceRecord { ..current(), as_of: -1 })
}

test sm_pr01_a_value_of_another_shape_is_rejected() fail {
  let data: Data = (450_000, 1)
  is_price_record(data)
}

test sm_pr01_launch_with_a_valid_record_passes() {
  mint(mint_tx())
}

test sm_pr01_launch_with_an_invalid_record_fails() fail {
  mint(
    Transaction {
      ..mint_tx(),
      outputs: [
        price_output(
          SettingsDatum {
            current: PriceRecord { ..current(), den: 0 },
            next: None,
            next_apply: None,
          },
        ),
      ],
    },
  )
}

test sm_pr01_proposing_an_invalid_record_fails() fail {
  propose(
    Transaction {
      ..propose_tx(1_460_000),
      outputs: [
        price_output(
          SettingsDatum {
            current: current(),
            next: Some(as_data(PriceRecord { ..next(), num: 0 })),
            next_apply: Some(1_460_000),
          },
        ),
      ],
    },
  )
}

// SM-PR02: the admin proposes and applies; apply waits for next_apply.

test sm_pr02_launch_without_the_admin_fails() fail {
  mint(Transaction { ..mint_tx(), withdrawals: [] })
}

test sm_pr02_the_admin_proposes() {
  propose(propose_tx(1_460_000))
}

test sm_pr02_a_proposal_without_the_admin_fails() fail {
  propose(Transaction { ..propose_tx(1_460_000), withdrawals: [] })
}

test sm_pr02_a_proposal_authorised_by_another_script_fails() fail {
  propose(
    Transaction {
      ..propose_tx(1_460_000),
      withdrawals: [Pair(Script(price_policy), 0)],
    },
  )
}

test sm_pr02_a_proposal_due_before_the_apply_delay_fails() fail {
  propose(propose_tx(1_459_999))
}

test sm_pr02_the_admin_applies_at_next_apply() {
  apply(apply_tx(1_460_000))
}

test sm_pr02_applying_one_ms_early_fails() fail {
  apply(apply_tx(1_459_999))
}

test sm_pr02_applying_without_the_admin_fails() fail {
  apply(Transaction { ..apply_tx(1_460_000), withdrawals: [] })
}

test sm_pr02_applying_another_value_than_proposed_fails() fail {
  apply(
    Transaction {
      ..apply_tx(1_460_000),
      outputs: [
        price_output(
          SettingsDatum {
            current: PriceRecord { ..next(), num: 999_999 },
            next: None,
            next_apply: None,
          },
        ),
      ],
    },
  )
}

test sm_pr02_moving_the_record_to_another_address_fails() fail {
  propose(
    Transaction {
      ..propose_tx(1_460_000),
      outputs: [
        Output {
          ..price_output(pending(1_460_000)),
          address: address.from_verification_key(admin_hash),
        },
      ],
    },
  )
}

fn close_tx() -> Transaction {
  Transaction {
    ..propose_tx(0),
    outputs: [],
    mint: assets.from_asset(price_policy, token_name, -1),
  }
}

test sm_pr02_the_admin_may_close_the_record() {
  record.spend(
    admin(),
    apply_delay_ms,
    Some(settled()),
    Close,
    price_ref,
    close_tx(),
  )
}

test sm_pr02_closing_needs_the_admin() fail {
  record.spend(
    admin(),
    apply_delay_ms,
    Some(settled()),
    Close,
    price_ref,
    Transaction { ..close_tx(), withdrawals: [] },
  )
}

test sm_pr02_burning_the_nft_alone_is_the_burn_rule() {
  record.mint(
    seed,
    admin(),
    token_name,
    Burn,
    price_policy,
    Transaction {
      ..transaction.placeholder,
      mint: assets.from_asset(price_policy, token_name, -1),
    },
  )
}
