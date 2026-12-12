//// Reading the protocol Settings and the price record. See `spec/v1.md` 4.3
//// and 4.4. Only Create and Take read either (spec 12.1): every other action
//// works from the position's own datum, so pausing or changing Settings never
//// blocks or moves a running loan (SM-G05, NP-19).

use aiken/collection/list
use cardano/assets
use cardano/transaction.{InlineDatum, Input}
use contracts_library/settings/types.{SettingsDatum} as library
use yieldloan/guard.{require}
use yieldloan/time.{ceil_div}
use yieldloan/types.{
  Asset, LoanClock, LoanTerms, PriceRecord, ProtocolSettings, bps,
  lovelace_per_ada,
}

/// Milliseconds in 365 days, the `Y` of the open fee formula.
pub const year_ms = 31_536_000_000

/// The `current` value of the reference input holding `nft`, a
/// ContractsLibrary Settings instance. Authenticated by its NFT only: anyone
/// can create a UTxO with the same datum, but only the real one holds the
/// token.
fn current(reference_inputs: List<Input>, nft: Asset, rule: String) -> Data {
  let holds_nft = fn(input: Input) {
    assets.quantity_of(input.output.value, nft.policy_id, nft.asset_name) == 1
  }
  when list.find(reference_inputs, holds_nft) is {
    Some(input) -> {
      expect InlineDatum(data) = input.output.datum
      expect datum: SettingsDatum = data
      datum.current
    }
    None -> fail rule
  }
}

/// The authentic Settings value.
pub fn read(
  reference_inputs: List<Input>,
  settings_nft: Asset,
) -> ProtocolSettings {
  expect settings: ProtocolSettings = current(
    reference_inputs,
    settings_nft,
    @"settings: no reference input holds the Settings NFT",
  )
  settings
}

/// Settings for an action that opens something new (Create, Take):
/// authentic and not paused (SM-C04, SM-T03).
pub fn read_open(
  reference_inputs: List<Input>,
  settings_nft: Asset,
) -> ProtocolSettings {
  let settings = read(reference_inputs, settings_nft)
  expect require(!settings.paused, @"settings: the protocol is paused")
  settings
}

/// The window lengths a loan copies from Settings when it is taken
/// (spec 12.1).
pub fn clock(settings: ProtocolSettings) -> LoanClock {
  LoanClock {
    repay_window_ms: settings.repay_window_ms,
    grace_ms: settings.grace_ms,
    notice_ms: settings.notice_ms,
  }
}

/// Open fee in principal units:
/// `ceil(P * (fee_fixed_ppm * Y + fee_per_year_ppm * T) / (1_000_000 * Y))`.
/// 0 in every v1 deployment; the rule stays so a fee can never be skipped.
pub fn protocol_fee(settings: ProtocolSettings, terms: LoanTerms) -> Int {
  ceil_div(
    terms.principal_amount * (
      settings.fee_fixed_ppm * year_ms + settings.fee_per_year_ppm * terms.term_ms
    ),
    1_000_000 * year_ms,
  )
}

/// The price a Take may use (SM-T04): held with the Settings `price_nft`,
/// positive, observed at or before the range's lower bound and at most
/// `max_price_age_ms` before it, and inside `[min_price, max_price]`.
pub fn read_price(
  reference_inputs: List<Input>,
  settings: ProtocolSettings,
  lower: Int,
) -> PriceRecord {
  expect price: PriceRecord = current(
    reference_inputs,
    settings.price_nft,
    @"price: no reference input holds the price NFT",
  )
  expect and {
      require(price.num > 0 && price.den > 0, @"price: num and den positive"),
      require(price.as_of <= lower, @"price: observed in the future"),
      require(
        lower - price.as_of <= settings.max_price_age_ms,
        @"price: stale, older than max_price_age_ms",
      ),
      require(
        settings.min_price.num * price.den <= price.num * settings.min_price.den,
        @"price: below min_price",
      ),
      require(
        price.num * settings.max_price.den <= settings.max_price.num * price.den,
        @"price: above max_price",
      ),
    }
  price
}

/// Collateral of a loan at `price` (SM-T05):
/// `max(min_collateral_lovelace,
///      ceil(principal * ratio_bps * 1e6 * den / (10_000 * num)))`.
pub fn collateral(terms: LoanTerms, price: PriceRecord) -> Int {
  let at_price = ceil_div(
    terms.principal_amount * terms.ratio_bps * lovelace_per_ada * price.den,
    bps * price.num,
  )
  if at_price > terms.min_collateral_lovelace {
    at_price
  } else {
    terms.min_collateral_lovelace
  }
}
