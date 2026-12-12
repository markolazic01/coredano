//// The Take price check (`lib/price/check.ak`): SM-T04, EC-01 (stale),
//// EC-02 (out of bounds), NP-18 (no price NFT). The loan validator's own
//// Take tests (oc/take, stream 1a) cover it again through the whole Take.

use cardano/address
use cardano/assets
use cardano/transaction.{InlineDatum, Input, Output, OutputReference}
use contracts_library/settings/types.{SettingsDatum} as library
use price/check.{fresh_price, is_usable, read}
use yieldloan/types.{Asset, Fraction, PriceRecord, ProtocolSettings}

const price_nft =
  Asset {
    policy_id: #"9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e",
    asset_name: "price",
  }

const fake_policy = #"fa4efa4efa4efa4efa4efa4efa4efa4efa4efa4efa4efa4efa4efa4e"

/// The tx lower bound used throughout.
const lower = 10_000_000

/// Devnet Settings (`docs/v1/INTERFACES.md` section 6): age 15 minutes,
/// price between 0.01 and 100 tUSDC per ADA.
fn settings() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: Asset {
      policy_id: #"c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
      asset_name: "tUSDC",
    },
    min_principal: 1_000_000,
    min_duration_ms: 120_000,
    max_duration_ms: 21_900_000,
    fee_fixed_ppm: 0,
    fee_per_year_ppm: 0,
    repay_window_ms: 60_000,
    grace_ms: 60_000,
    max_validity_ms: 600_000,
    treasury_address: address.from_verification_key(
      #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e",
    ),
    paused: False,
    min_ratio_bps: 25_000,
    max_ratio_bps: 50_000,
    price_nft,
    max_price_age_ms: 900_000,
    min_price: Fraction { num: 10_000, den: 1 },
    max_price: Fraction { num: 100_000_000, den: 1 },
    notice_ms: 120_000,
    treasury_share_bps: 1_000,
  }
}

/// 1 ADA = 0.45 tUSDC, observed one minute before the lower bound.
fn record() -> PriceRecord {
  PriceRecord { num: 450_000, den: 1, as_of: lower - 60_000 }
}

fn price_input_of(nft: Asset, current: Data, next: Option<Data>) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e",
      output_index: 0,
    },
    output: Output {
      address: address.from_script(nft.policy_id),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(nft.policy_id, nft.asset_name, 1),
      datum: InlineDatum(
        SettingsDatum {
          current,
          next,
          next_apply: when next is {
            Some(_) -> Some(lower + 1)
            None -> None
          },
        },
      ),
      reference_script: None,
    },
  }
}

fn price_input(r: PriceRecord) -> Input {
  price_input_of(price_nft, r, None)
}

fn usable(r: PriceRecord) -> Bool {
  is_usable(r, lower, settings())
}

// SM-T04 passes.

test sm_t04_a_fresh_price_in_bounds_is_read_and_returned() {
  fresh_price([price_input(record())], lower, settings()) == record()
}

test sm_t04_the_price_input_is_found_among_other_reference_inputs() {
  let other = Input {
    ..price_input(record()),
    output: Output {
      ..price_input(record()).output,
      value: assets.from_lovelace(5_000_000),
    },
  }
  read([other, price_input(record())], price_nft) == record()
}

test sm_t04_a_pending_proposal_is_ignored() {
  let pending: Data = PriceRecord { ..record(), num: 999_999_999_999 }
  read([price_input_of(price_nft, record(), Some(pending))], price_nft) == record()
}

// NP-18: no price input, or a record without the price NFT.

test np_18_sm_t04_no_price_input_fails() fail {
  fresh_price([], lower, settings()) == record()
}

test np_18_sm_t04_a_fake_price_without_the_nft_fails() fail {
  fresh_price(
    [
      price_input_of(
        Asset { ..price_nft, policy_id: fake_policy },
        record(),
        None,
      ),
    ],
    lower,
    settings(),
  ) == record()
}

test sm_t04_a_price_input_holding_another_token_fails() fail {
  let input = price_input(record())
  fresh_price(
    [
      Input {
        ..input,
        output: Output {
          ..input.output,
          value: input.output.value |> assets.add(fake_policy, "x", 1),
        },
      },
    ],
    lower,
    settings(),
  ) == record()
}

test sm_t04_a_record_of_another_shape_fails() fail {
  let not_a_price: Data = (450_000, 1)
  read([price_input_of(price_nft, not_a_price, None)], price_nft) == record()
}

// EC-01: age. Passes at exactly max_price_age_ms, fails 1 ms later.

test ec_01_sm_t04_a_price_exactly_max_age_old_passes() {
  usable(PriceRecord { ..record(), as_of: lower - 900_000 })
}

test ec_01_sm_t04_a_price_stale_by_1_ms_fails() {
  !usable(PriceRecord { ..record(), as_of: lower - 900_001 })
}

test ec_01_sm_t04_fresh_price_fails_when_stale() fail {
  fresh_price(
    [price_input(PriceRecord { ..record(), as_of: lower - 900_001 })],
    lower,
    settings(),
  ) == record()
}

test sm_t04_a_price_observed_at_the_lower_bound_passes() {
  usable(PriceRecord { ..record(), as_of: lower })
}

test sm_t04_a_future_price_fails() {
  !usable(PriceRecord { ..record(), as_of: lower + 1 })
}

// EC-02: bounds, compared as rationals.

test ec_02_sm_t04_the_min_and_max_prices_pass() {
  and {
    usable(PriceRecord { ..record(), num: 10_000, den: 1 }),
    usable(PriceRecord { ..record(), num: 100_000_000, den: 1 }),
  }
}

test ec_02_sm_t04_below_min_fails() {
  and {
    !usable(PriceRecord { ..record(), num: 9_999, den: 1 }),
    // 19_999 / 2 = 9_999.5 < 10_000
    !usable(PriceRecord { ..record(), num: 19_999, den: 2 }),
  }
}

test ec_02_sm_t04_above_max_fails() {
  and {
    !usable(PriceRecord { ..record(), num: 100_000_001, den: 1 }),
    // 200_000_001 / 2 = 100_000_000.5 > 100_000_000
    !usable(PriceRecord { ..record(), num: 200_000_001, den: 2 }),
  }
}

test ec_02_sm_t04_fractional_bounds_compare_exactly() {
  let s = ProtocolSettings {
    ..settings(),
    min_price: Fraction { num: 1, den: 3 },
    max_price: Fraction { num: 2, den: 3 },
  }
  and {
    is_usable(PriceRecord { ..record(), num: 1, den: 3 }, lower, s),
    is_usable(PriceRecord { ..record(), num: 2, den: 6 }, lower, s),
    !is_usable(PriceRecord { ..record(), num: 33, den: 100 }, lower, s),
    is_usable(PriceRecord { ..record(), num: 66, den: 100 }, lower, s),
    !is_usable(PriceRecord { ..record(), num: 67, den: 100 }, lower, s),
  }
}

test ec_02_sm_t04_fresh_price_fails_out_of_bounds() fail {
  fresh_price(
    [price_input(PriceRecord { ..record(), num: 9_999 })],
    lower,
    settings(),
  ) == record()
}

// Zero or negative values never pass, whatever the bounds.

test sm_t04_zero_numerator_or_denominator_fails() {
  let open = ProtocolSettings {
    ..settings(),
    min_price: Fraction { num: 0, den: 1 },
    max_price: Fraction { num: 1_000_000_000_000, den: 1 },
  }
  and {
    !is_usable(PriceRecord { ..record(), num: 0 }, lower, open),
    !is_usable(PriceRecord { ..record(), den: 0 }, lower, open),
    !is_usable(PriceRecord { ..record(), num: -1, den: -1 }, lower, open),
  }
}
