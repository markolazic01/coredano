//// The YieldLoan Settings UTxO: the ContractsLibrary Settings contract, with
//// one admin credential for propose and apply. See `spec/yieldloan.md`,
//// Settings value.

use aiken/fuzz
use cardano/address.{Address, Credential, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/settings/reference.{reference_mint, reference_spend}
use contracts_library/settings/types.{
  MintRedeemer, SettingsDatum, SpendRedeemer,
}

/// `ProtocolSettings` as `on-chain/lib/yieldloan/types.ak` defines it. This
/// project does not depend on the YieldLoan one, so the shape is repeated.
pub type Asset {
  policy_id: PolicyId,
  asset_name: AssetName,
}

pub type ProtocolSettings {
  version: Int,
  principal_asset: Asset,
  min_principal: Int,
  min_duration_ms: Int,
  max_duration_ms: Int,
  fee_fixed_ppm: Int,
  fee_per_year_ppm: Int,
  repay_window_ms: Int,
  grace_ms: Int,
  max_validity_ms: Int,
  treasury_address: Address,
  paused: Bool,
}

/// A value is admissible when it is a `ProtocolSettings` whose ranges give
/// every loan an ordered life: it opens before its repay window (the shortest
/// term is longer than the window), the window is not empty, and default
/// comes after it. See `spec/yieldloan.md`, Settings value.
pub fn is_protocol_settings(data: Data) -> Bool {
  expect s: ProtocolSettings = data
  and {
    s.min_principal > 0,
    s.min_duration_ms > s.repay_window_ms,
    s.min_duration_ms <= s.max_duration_ms,
    s.fee_fixed_ppm >= 0,
    s.fee_per_year_ppm >= 0,
    s.repay_window_ms > 0,
    s.grace_ms >= 0,
    s.max_validity_ms > 0,
  }
}

validator settings(
  seed: OutputReference,
  admin: Credential,
  token_name: AssetName,
  apply_delay_ms: Int,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, self: Transaction) {
    reference_mint(
      seed,
      admin,
      token_name,
      redeemer,
      policy_id,
      self,
      is_protocol_settings,
    )
  }

  spend(
    datum: Option<SettingsDatum>,
    redeemer: SpendRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    reference_spend(
      admin,
      admin,
      apply_delay_ms,
      datum,
      redeemer,
      own_ref,
      self,
      is_protocol_settings,
    )
  }

  else(_) {
    fail
  }
}

// The devnet and preprod values in off-chain/src/deploy/deploy.ts pass.

fn sample() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: Asset { policy_id: #"00", asset_name: "tUSDC" },
    min_principal: 1_000_000,
    min_duration_ms: 120_000,
    max_duration_ms: 31_536_000_000,
    fee_fixed_ppm: 0,
    fee_per_year_ppm: 0,
    repay_window_ms: 60_000,
    grace_ms: 60_000,
    max_validity_ms: 600_000,
    treasury_address: Address {
      payment_credential: VerificationKey(#"01"),
      stake_credential: None,
    },
    paused: False,
  }
}

fn admits(s: ProtocolSettings) -> Bool {
  let data: Data = s
  is_protocol_settings(data)
}

test devnet_settings_are_admissible() {
  admits(sample())
}

test preprod_settings_are_admissible() {
  admits(
    ProtocolSettings {
      ..sample(),
      min_duration_ms: 1_209_600_000,
      repay_window_ms: 604_800_000,
      grace_ms: 259_200_000,
      max_validity_ms: 3_600_000,
    },
  )
}

test zero_grace_is_admissible() {
  admits(ProtocolSettings { ..sample(), grace_ms: 0 })
}

test a_window_as_long_as_the_shortest_term_is_rejected() {
  !admits(ProtocolSettings { ..sample(), repay_window_ms: 120_000 })
}

test an_empty_repay_window_is_rejected() {
  !admits(ProtocolSettings { ..sample(), repay_window_ms: 0 })
}

test a_negative_grace_is_rejected() {
  !admits(ProtocolSettings { ..sample(), grace_ms: -1 })
}

test a_minimum_term_above_the_maximum_is_rejected() {
  !admits(ProtocolSettings { ..sample(), max_duration_ms: 119_999 })
}

test a_zero_min_principal_is_rejected() {
  !admits(ProtocolSettings { ..sample(), min_principal: 0 })
}

test a_negative_fee_is_rejected() {
  and {
    !admits(ProtocolSettings { ..sample(), fee_fixed_ppm: -1 }),
    !admits(ProtocolSettings { ..sample(), fee_per_year_ppm: -1 }),
  }
}

test a_zero_max_validity_is_rejected() {
  !admits(ProtocolSettings { ..sample(), max_validity_ms: 0 })
}

test a_value_of_another_shape_is_rejected() fail {
  let data: Data = (1, 2)
  is_protocol_settings(data)
}

/// Admitted Settings give every term an ordered loan window:
/// opened_at < repay_from < default_from (spec/yieldloan.md, Time).
test prop_admitted_settings_order_every_loan(
  (window, grace, extra) via fuzz.tuple3(
    fuzz.int_between(-1000, 1_000_000),
    fuzz.int_between(-1000, 1_000_000),
    fuzz.int_between(0, 1_000_000),
  ),
) {
  let s = ProtocolSettings {
    ..sample(),
    repay_window_ms: window,
    grace_ms: grace,
  }
  if admits(s) {
    let opened_at = 0
    let maturity = opened_at + s.min_duration_ms + extra
    let repay_from = maturity - s.repay_window_ms
    let default_from = maturity + s.grace_ms
    opened_at < repay_from && repay_from < default_from
  } else {
    True
  }
}
