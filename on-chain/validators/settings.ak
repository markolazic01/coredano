//// The YieldLoan Settings UTxO: the ContractsLibrary Settings contract, with
//// one admin credential for propose and apply. See `spec/yieldloan.md`,
//// Settings value.

use aiken/fuzz
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/settings/reference.{reference_mint, reference_spend}
use contracts_library/settings/types.{
  MintRedeemer, SettingsDatum, SpendRedeemer,
} as library
use yieldloan/guard.{is_payable}
use yieldloan/types.{Asset, Fraction, ProtocolSettings, bps}

/// One million parts per million: a fee rate of 100%.
pub const ppm = 1_000_000

/// The shortest repay window Settings may set. A transaction's validity range
/// is counted in whole slots, so a window of a few milliseconds would open
/// loans that nobody can repay.
pub const min_repay_window_ms = 60_000

/// The widest accept validity range Settings may allow: three hours. The loan
/// opens at the range's upper bound, so a wider range would let a borrower
/// hold the principal for longer than the term the lender agreed to.
pub const max_validity_cap_ms = 10_800_000

/// The shortest notice Settings may set: a minute, as for the repay window
/// (external review 2, item 3). With no notice and no grace, a lender could
/// give notice on a Renewable loan and claim the collateral a slot later.
pub const min_notice_ms = 60_000

/// The largest treasury share of a withdrawal: 20% (external review 2, item
/// 2). The stake script reads the share when rewards are withdrawn, so this
/// cap is the most a Settings change can take from a running loan's yield.
pub const max_treasury_share_bps = 2_000

/// A value is admissible when it is a `ProtocolSettings` whose ranges give
/// every loan an ordered life: it opens before its repay window (the shortest
/// term is longer than the window), the window is long enough to hit, and
/// default comes after it. The fee rates, the accept range, the treasury and
/// the principal asset are bounded too, so the admin cannot set a value that
/// traps or overcharges the loans opened under it. The v1 fields: a ratio of
/// at least 100%, a well-formed price NFT, a positive price age, positive
/// price bounds in order, a notice of at least `min_notice_ms` and a treasury
/// share of at most `max_treasury_share_bps` (20%). See `spec/v1.md` 4.4 and `docs/v1/INTERFACES.md` 1.2.
pub fn is_protocol_settings(data: Data) -> Bool {
  expect s: ProtocolSettings = data
  and {
    s.min_principal > 0,
    s.min_duration_ms > s.repay_window_ms,
    s.min_duration_ms <= s.max_duration_ms,
    s.fee_fixed_ppm >= 0,
    s.fee_fixed_ppm <= ppm,
    s.fee_per_year_ppm >= 0,
    s.fee_per_year_ppm <= ppm,
    s.repay_window_ms >= min_repay_window_ms,
    s.grace_ms >= 0,
    s.max_validity_ms > 0,
    s.max_validity_ms <= max_validity_cap_ms,
    is_payable(s.treasury_address),
    is_asset(s.principal_asset),
    // v1 (docs/v1/INTERFACES.md 1.2, "Settings admissibility")
    s.min_ratio_bps >= bps,
    s.min_ratio_bps <= s.max_ratio_bps,
    is_asset(s.price_nft),
    s.max_price_age_ms > 0,
    is_positive(s.min_price),
    is_positive(s.max_price),
    s.min_price.num * s.max_price.den <= s.max_price.num * s.min_price.den,
    s.notice_ms >= min_notice_ms,
    s.treasury_share_bps >= 0,
    s.treasury_share_bps <= max_treasury_share_bps,
  }
}

/// A token id the ledger accepts: a 28-byte policy id, a name of at most 32
/// bytes.
fn is_asset(asset: Asset) -> Bool {
  bytearray.length(asset.policy_id) == 28 && bytearray.length(asset.asset_name) <= 32
}

/// A positive rational.
fn is_positive(f: Fraction) -> Bool {
  f.num > 0 && f.den > 0
}

validator settings(
  seed: OutputReference,
  admin: Credential,
  token_name: AssetName,
  apply_delay_ms: Int,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, self: Transaction) {
    // SM-ST04: the Settings NFT is never burned (external review 2, item 2).
    expect library.Mint { .. } = redeemer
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
    // SM-ST04: the instance is never closed (external review 2, item 2).
    expect redeemer != library.Close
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

// The devnet, preview and preprod values of docs/v1/INTERFACES.md section 6
// pass (SM-ST03).

fn sample() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: Asset {
      policy_id: #"00000000000000000000000000000000000000000000000000000000",
      asset_name: "tUSDC",
    },
    min_principal: 1_000_000,
    min_duration_ms: 120_000,
    max_duration_ms: 31_536_000_000,
    fee_fixed_ppm: 0,
    fee_per_year_ppm: 0,
    repay_window_ms: 60_000,
    grace_ms: 60_000,
    max_validity_ms: 600_000,
    treasury_address: Address {
      payment_credential: VerificationKey(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      stake_credential: None,
    },
    paused: False,
    // v1 additions (spec/v1.md 4.4). Their admissible ranges are stream 1b's
    // (docs/v1/status/onchain-stake.md); these are the devnet values of
    // docs/v1/INTERFACES.md section 6.
    min_ratio_bps: 25_000,
    max_ratio_bps: 50_000,
    price_nft: Asset {
      policy_id: #"00000000000000000000000000000000000000000000000000000002",
      asset_name: "price",
    },
    max_price_age_ms: 900_000,
    min_price: Fraction { num: 10_000, den: 1 },
    max_price: Fraction { num: 100_000_000, den: 1 },
    notice_ms: 120_000,
    treasury_share_bps: 1_000,
  }
}

fn admits(s: ProtocolSettings) -> Bool {
  let data: Data = s
  is_protocol_settings(data)
}

test sm_st01_devnet_settings_are_admissible() {
  admits(sample())
}

test sm_st01_preprod_settings_are_admissible() {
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

test sm_st01_zero_grace_is_admissible() {
  admits(ProtocolSettings { ..sample(), grace_ms: 0 })
}

test sm_st01_a_window_as_long_as_the_shortest_term_is_rejected() {
  !admits(ProtocolSettings { ..sample(), repay_window_ms: 120_000 })
}

test sm_st01_an_empty_repay_window_is_rejected() {
  !admits(ProtocolSettings { ..sample(), repay_window_ms: 0 })
}

test sm_st01_a_repay_window_under_a_minute_is_rejected() {
  and {
    !admits(ProtocolSettings { ..sample(), repay_window_ms: 1 }),
    !admits(ProtocolSettings { ..sample(), repay_window_ms: 59_999 }),
    admits(ProtocolSettings { ..sample(), repay_window_ms: 60_000 }),
  }
}

test sm_st01_a_fee_rate_above_one_hundred_percent_is_rejected() {
  and {
    admits(ProtocolSettings { ..sample(), fee_fixed_ppm: 1_000_000 }),
    !admits(ProtocolSettings { ..sample(), fee_fixed_ppm: 1_000_001 }),
    admits(ProtocolSettings { ..sample(), fee_per_year_ppm: 1_000_000 }),
    !admits(ProtocolSettings { ..sample(), fee_per_year_ppm: 1_000_001 }),
  }
}

test sm_st01_an_accept_range_wider_than_three_hours_is_rejected() {
  and {
    admits(ProtocolSettings { ..sample(), max_validity_ms: 10_800_000 }),
    !admits(ProtocolSettings { ..sample(), max_validity_ms: 10_800_001 }),
  }
}

test sm_st01_an_unpayable_treasury_is_rejected() {
  !admits(
    ProtocolSettings {
      ..sample(),
      treasury_address: Address {
        payment_credential: VerificationKey(#"01"),
        stake_credential: None,
      },
    },
  )
}

test sm_st01_a_malformed_principal_asset_is_rejected() {
  and {
    !admits(
      ProtocolSettings {
        ..sample(),
        principal_asset: Asset { policy_id: #"00", asset_name: "tUSDC" },
      },
    ),
    !admits(
      ProtocolSettings {
        ..sample(),
        principal_asset: Asset {
          policy_id: #"00000000000000000000000000000000000000000000000000000000",
          asset_name: "a name that is longer than 32 bytes..",
        },
      },
    ),
  }
}

test sm_st01_a_negative_grace_is_rejected() {
  !admits(ProtocolSettings { ..sample(), grace_ms: -1 })
}

test sm_st01_a_minimum_term_above_the_maximum_is_rejected() {
  !admits(ProtocolSettings { ..sample(), max_duration_ms: 119_999 })
}

test sm_st01_a_zero_min_principal_is_rejected() {
  !admits(ProtocolSettings { ..sample(), min_principal: 0 })
}

test sm_st01_a_negative_fee_is_rejected() {
  and {
    !admits(ProtocolSettings { ..sample(), fee_fixed_ppm: -1 }),
    !admits(ProtocolSettings { ..sample(), fee_per_year_ppm: -1 }),
  }
}

test sm_st01_a_zero_max_validity_is_rejected() {
  !admits(ProtocolSettings { ..sample(), max_validity_ms: 0 })
}

test sm_st01_a_value_of_another_shape_is_rejected() fail {
  let data: Data = (1, 2)
  is_protocol_settings(data)
}

/// Admitted Settings give every term an ordered loan window:
/// opened_at < repay_from < default_from (spec/yieldloan.md, Time).
test sm_st01_prop_admitted_settings_order_every_loan(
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

// SM-ST03: the network values of docs/v1/INTERFACES.md section 6.

test sm_st03_devnet_values_are_admissible() {
  admits(sample())
}

test sm_st03_preview_and_preprod_values_are_admissible() {
  admits(
    ProtocolSettings {
      ..sample(),
      min_duration_ms: 1_209_600_000,
      max_duration_ms: 31_536_000_000,
      repay_window_ms: 604_800_000,
      grace_ms: 259_200_000,
      notice_ms: 1_209_600_000,
      max_validity_ms: 3_600_000,
      max_price_age_ms: 3_600_000,
    },
  )
}

// SM-ST02: each v1 bound, held at the edge and broken by one.

test sm_st02_min_ratio_at_least_100_percent() {
  and {
    admits(ProtocolSettings { ..sample(), min_ratio_bps: 10_000 }),
    !admits(ProtocolSettings { ..sample(), min_ratio_bps: 9_999 }),
  }
}

test sm_st02_min_ratio_at_most_max_ratio() {
  and {
    admits(
      ProtocolSettings {
        ..sample(),
        min_ratio_bps: 50_000,
        max_ratio_bps: 50_000,
      },
    ),
    !admits(
      ProtocolSettings {
        ..sample(),
        min_ratio_bps: 50_001,
        max_ratio_bps: 50_000,
      },
    ),
  }
}

test sm_st02_price_nft_well_formed() {
  and {
    !admits(
      ProtocolSettings {
        ..sample(),
        price_nft: Asset { policy_id: #"00", asset_name: "price" },
      },
    ),
    admits(
      ProtocolSettings {
        ..sample(),
        price_nft: Asset {
          policy_id: #"00000000000000000000000000000000000000000000000000000002",
          asset_name: #"0000000000000000000000000000000000000000000000000000000000000000",
        },
      },
    ),
    !admits(
      ProtocolSettings {
        ..sample(),
        price_nft: Asset {
          policy_id: #"00000000000000000000000000000000000000000000000000000002",
          asset_name: #"000000000000000000000000000000000000000000000000000000000000000000",
        },
      },
    ),
  }
}

test sm_st02_max_price_age_positive() {
  and {
    admits(ProtocolSettings { ..sample(), max_price_age_ms: 1 }),
    !admits(ProtocolSettings { ..sample(), max_price_age_ms: 0 }),
  }
}

test sm_st02_price_bounds_positive() {
  and {
    !admits(
      ProtocolSettings { ..sample(), min_price: Fraction { num: 0, den: 1 } },
    ),
    !admits(
      ProtocolSettings { ..sample(), min_price: Fraction { num: 1, den: 0 } },
    ),
    !admits(
      ProtocolSettings { ..sample(), max_price: Fraction { num: 0, den: 1 } },
    ),
    !admits(
      ProtocolSettings { ..sample(), max_price: Fraction { num: 1, den: 0 } },
    ),
    !admits(
      ProtocolSettings {
        ..sample(),
        min_price: Fraction { num: -1, den: -1 },
        max_price: Fraction { num: 2, den: 1 },
      },
    ),
  }
}

test sm_st02_min_price_at_most_max_price() {
  and {
    admits(
      ProtocolSettings {
        ..sample(),
        min_price: Fraction { num: 1, den: 3 },
        max_price: Fraction { num: 2, den: 6 },
      },
    ),
    !admits(
      ProtocolSettings {
        ..sample(),
        min_price: Fraction { num: 34, den: 100 },
        max_price: Fraction { num: 1, den: 3 },
      },
    ),
  }
}

test sm_st02_notice_at_least_a_minute() {
  and {
    admits(ProtocolSettings { ..sample(), notice_ms: 60_000 }),
    !admits(ProtocolSettings { ..sample(), notice_ms: 59_999 }),
    !admits(ProtocolSettings { ..sample(), notice_ms: 0 }),
    !admits(ProtocolSettings { ..sample(), notice_ms: -1 }),
  }
}

// External review 2, item 3: with notice 0 and grace 0 a lender could give
// notice on a Renewable loan and claim the collateral in the next slot.
test sm_st02_review2_zero_notice_with_zero_grace_is_rejected() {
  and {
    admits(ProtocolSettings { ..sample(), grace_ms: 0 }),
    !admits(ProtocolSettings { ..sample(), notice_ms: 0, grace_ms: 0 }),
  }
}

// External review 2, item 2: the stake script reads the share when rewards
// are withdrawn, so a share of up to 100% would let the admin take all the
// yield of running loans. At most 20%.
test sm_st02_treasury_share_between_0_and_20_percent() {
  and {
    admits(ProtocolSettings { ..sample(), treasury_share_bps: 0 }),
    admits(ProtocolSettings { ..sample(), treasury_share_bps: 2_000 }),
    !admits(ProtocolSettings { ..sample(), treasury_share_bps: 2_001 }),
    !admits(ProtocolSettings { ..sample(), treasury_share_bps: 10_000 }),
    !admits(ProtocolSettings { ..sample(), treasury_share_bps: -1 }),
  }
}

// SM-ST04 (external review 2, item 2): the Settings NFT can never be burned
// nor the instance closed. Without Settings every non-zero reward withdrawal
// fails, and closing a position needs a zero balance, so lender funds would
// be stuck forever. The library's own Close and Burn accept these
// transactions (the `_library_` tests); the wrapper refuses them.

const st_admin = #"0000000000000000000000000000000000000000000000000000000a"

const st_seed =
  OutputReference {
    transaction_id: #"1111111111111111111111111111111111111111111111111111111111111111",
    output_index: 0,
  }

const st_ref =
  OutputReference {
    transaction_id: #"2222222222222222222222222222222222222222222222222222222222222222",
    output_index: 0,
  }

const st_policy = #"0000000000000000000000000000000000000000000000000000000b"

fn st_datum() -> SettingsDatum {
  SettingsDatum { current: sample(), next: None, next_apply: None }
}

/// The admin spends the instance and burns its NFT: what Close and Burn ask.
fn st_close_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: st_ref,
        output: Output {
          address: Address {
            payment_credential: Script(st_policy),
            stake_credential: None,
          },
          value: assets.from_lovelace(5_000_000)
            |> assets.add(st_policy, "settings", 1),
          datum: InlineDatum(st_datum()),
          reference_script: None,
        },
      },
    ],
    mint: assets.from_asset(st_policy, "settings", -1),
    extra_signatories: [st_admin],
  }
}

test sm_st04_library_close_accepts_the_admin_close() {
  reference_spend(
    VerificationKey(st_admin),
    VerificationKey(st_admin),
    0,
    Some(st_datum()),
    library.Close,
    st_ref,
    st_close_tx(),
    is_protocol_settings,
  )
}

test sm_st04_close_is_rejected() fail {
  settings.spend(
    st_seed,
    VerificationKey(st_admin),
    "settings",
    0,
    Some(st_datum()),
    library.Close,
    st_ref,
    st_close_tx(),
  )
}

test sm_st04_library_burn_accepts_the_burn() {
  reference_mint(
    st_seed,
    VerificationKey(st_admin),
    "settings",
    library.Burn,
    st_policy,
    st_close_tx(),
    is_protocol_settings,
  )
}

test sm_st04_burn_is_rejected() fail {
  settings.mint(
    st_seed,
    VerificationKey(st_admin),
    "settings",
    0,
    library.Burn,
    st_policy,
    st_close_tx(),
  )
}
