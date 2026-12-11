//// Test fixtures: one valid transaction per action, which each test then
//// breaks in exactly one way. Not used by the validator.

use aiken/interval.{Finite, Interval, IntervalBound}
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  ValidityRange,
}
use contracts_library/settings/types.{SettingsDatum} as library
use yieldloan/payout
use yieldloan/position.{position_name}
use yieldloan/settings
use yieldloan/types.{Active, Asset, LoanTerms, Offer, ProtocolSettings}

// Identifiers. Every hash is 28 bytes, as on the ledger.

pub const policy: PolicyId =
  #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0"

pub const settings_nft =
  Asset {
    policy_id: #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
    asset_name: "settings",
  }

pub const principal =
  Asset {
    policy_id: #"c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
    asset_name: "tUSDC",
  }

pub const lender_key =
  #"1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e"

pub const lender_stake_key =
  #"15151515151515151515151515151515151515151515151515151515"

pub const borrower_key =
  #"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0"

pub const attacker_key =
  #"bad0bad0bad0bad0bad0bad0bad0bad0bad0bad0bad0bad0bad0bad0"

pub const treasury_key =
  #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e"

pub const seed =
  OutputReference {
    transaction_id: #"5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed",
    output_index: 0,
  }

pub const offer_ref =
  OutputReference {
    transaction_id: #"0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe",
    output_index: 0,
  }

pub const loan_ref =
  OutputReference {
    transaction_id: #"10a110a110a110a110a110a110a110a110a110a110a110a110a110a110a110a1",
    output_index: 0,
  }

// Amounts and times.

pub const reserve = 2_000_000

pub const expires_at = 1_000_000_000

pub const opened_at = 500_000_000

pub fn name() -> AssetName {
  position_name(seed)
}

pub fn script_address() -> Address {
  address.from_script(policy)
}

pub fn key_address(key: ByteArray) -> Address {
  address.from_verification_key(key)
}

pub fn lender_address() -> Address {
  key_address(lender_key) |> address.with_delegation_key(lender_key)
}

pub fn borrower_address() -> Address {
  key_address(borrower_key)
}

/// The collateral's address: the script, staked to the lender.
pub fn loan_address(terms: LoanTerms) -> Address {
  Address {
    payment_credential: Script(policy),
    stake_credential: Some(Inline(terms.lender_stake)),
  }
}

pub fn protocol_settings() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: principal,
    min_principal: 1_000_000,
    min_duration_ms: 60_000,
    max_duration_ms: 31_536_000_000,
    fee_fixed_ppm: 5_000,
    fee_per_year_ppm: 10_000,
    repay_window_ms: 600_000,
    grace_ms: 300_000,
    max_validity_ms: 600_000,
    treasury_address: key_address(treasury_key),
    paused: False,
  }
}

pub fn terms() -> LoanTerms {
  LoanTerms {
    lender_address: lender_address(),
    lender_stake: VerificationKey(lender_stake_key),
    principal_asset: principal,
    principal_amount: 100_000_000,
    repay_amount: 105_000_000,
    collateral_lovelace: 500_000_000,
    duration_ms: 3_600_000,
  }
}

pub fn fee() -> Int {
  settings.protocol_fee(protocol_settings(), terms())
}

pub fn range(lower: Int, upper: Int) -> ValidityRange {
  Interval {
    lower_bound: IntervalBound { bound_type: Finite(lower), is_inclusive: True },
    upper_bound: IntervalBound {
      bound_type: Finite(upper),
      is_inclusive: False,
    },
  }
}

pub fn wallet_input(ref: OutputReference, key: ByteArray) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: key_address(key),
      value: assets.from_lovelace(10_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// A Settings UTxO, authentic when `nft` is the real Settings NFT.
pub fn settings_input_with(s: ProtocolSettings, nft: Asset) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"5e775e775e775e775e775e775e775e775e775e775e775e775e775e775e775e77",
      output_index: 0,
    },
    output: Output {
      address: address.from_script(
        #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
      ),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(nft.policy_id, nft.asset_name, 1),
      datum: InlineDatum(
        SettingsDatum { current: s, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

pub fn settings_input(s: ProtocolSettings) -> Input {
  settings_input_with(s, settings_nft)
}

pub fn nft(position_name: AssetName) -> assets.Assets {
  assets.from_asset(policy, position_name, 1)
}

// Create offer.

pub fn offer_output(t: LoanTerms) -> Output {
  Output {
    address: script_address(),
    value: assets.from_lovelace(reserve)
      |> assets.merge(nft(name()))
      |> assets.add(
          t.principal_asset.policy_id,
          t.principal_asset.asset_name,
          t.principal_amount,
        ),
    datum: InlineDatum(Offer { terms: t, expires_at }),
    reference_script: None,
  }
}

pub fn create_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [wallet_input(seed, lender_key)],
    reference_inputs: [settings_input(protocol_settings())],
    outputs: [offer_output(terms())],
    mint: nft(name()),
    extra_signatories: [lender_key],
  }
}

// Cancel and accept.

pub fn offer_input_named(
  ref: OutputReference,
  position_name: AssetName,
) -> Input {
  let output = offer_output(terms())
  Input {
    output_reference: ref,
    output: Output {
      ..output,
      value: assets.from_lovelace(reserve)
        |> assets.merge(nft(position_name))
        |> assets.add(principal.policy_id, principal.asset_name, 100_000_000),
    },
  }
}

pub fn offer_input() -> Input {
  offer_input_named(offer_ref, name())
}

pub fn cancel_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [offer_input()],
    outputs: [],
    mint: assets.from_asset(policy, name(), -1),
    extra_signatories: [lender_key],
  }
}

pub fn active_datum(t: LoanTerms) -> types.PositionDatum {
  let s = protocol_settings()
  let maturity = opened_at + t.duration_ms
  Active {
    terms: t,
    borrower_address: borrower_address(),
    reserve_lovelace: reserve,
    repay_from: maturity - s.repay_window_ms,
    default_from: maturity + s.grace_ms,
  }
}

pub fn loan_output() -> Output {
  Output {
    address: loan_address(terms()),
    value: assets.from_lovelace(terms().collateral_lovelace + reserve)
      |> assets.merge(nft(name())),
    datum: InlineDatum(active_datum(terms())),
    reference_script: None,
  }
}

pub fn treasury_output(amount: Int) -> Output {
  Output {
    address: key_address(treasury_key),
    value: assets.from_lovelace(2_000_000)
      |> assets.add(principal.policy_id, principal.asset_name, amount),
    datum: NoDatum,
    reference_script: None,
  }
}

pub fn accept_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [offer_input(), wallet_input(seed, borrower_key)],
    reference_inputs: [settings_input(protocol_settings())],
    outputs: [loan_output(), treasury_output(fee())],
    validity_range: range(opened_at - 120_000, opened_at),
  }
}

// Repay and claim default.

pub fn loan_input_named(ref: OutputReference, position_name: AssetName) -> Input {
  let output = loan_output()
  Input {
    output_reference: ref,
    output: Output {
      ..output,
      value: assets.from_lovelace(terms().collateral_lovelace + reserve)
        |> assets.merge(nft(position_name)),
    },
  }
}

pub fn loan_input() -> Input {
  loan_input_named(loan_ref, name())
}

pub fn repay_from() -> Int {
  opened_at + terms().duration_ms - protocol_settings().repay_window_ms
}

pub fn default_from() -> Int {
  opened_at + terms().duration_ms + protocol_settings().grace_ms
}

pub fn lender_payout(
  position_name: AssetName,
  amount: Int,
  lovelace: Int,
) -> Output {
  Output {
    address: lender_address(),
    value: assets.from_lovelace(lovelace)
      |> assets.add(principal.policy_id, principal.asset_name, amount),
    datum: payout.tag(position_name),
    reference_script: None,
  }
}

pub fn borrower_payout(lovelace: Int) -> Output {
  Output {
    address: borrower_address(),
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

pub fn repay_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [loan_input(), wallet_input(seed, borrower_key)],
    outputs: [
      lender_payout(name(), terms().repay_amount, reserve),
      borrower_payout(terms().collateral_lovelace),
    ],
    mint: assets.from_asset(policy, name(), -1),
    validity_range: range(repay_from(), repay_from() + 60_000),
  }
}

pub fn claim_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [loan_input(), wallet_input(seed, lender_key)],
    outputs: [lender_payout(name(), 0, terms().collateral_lovelace + reserve)],
    mint: assets.from_asset(policy, name(), -1),
    validity_range: range(default_from(), default_from() + 60_000),
  }
}
