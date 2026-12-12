//// The price check of Take (`spec/v1.md` 4.3, `docs/v1/STATE_MACHINES.md`
//// SM-T04, EC-01, EC-02, NP-18), for the loan validator to call. It is the
//// only place that reads the price, so a later oracle (Pyth on mainnet)
//// replaces this module and nothing else.
////
//// ```aiken
//// use price/check
//// // in Take, with `settings` the authentic ProtocolSettings and `lower`
//// // the finite lower bound of the validity range:
//// let price = check.fresh_price(self.reference_inputs, lower, settings)
//// // collateral = max(min_collateral, ceil(principal × ratio × 1e6 × price.den
//// //                                        / (10_000 × price.num)))
//// ```

use aiken/collection/list
use cardano/assets
use cardano/transaction.{InlineDatum, Input}
use contracts_library/settings/types.{SettingsDatum} as library
use yieldloan/types.{Asset, Fraction, PriceRecord, ProtocolSettings}

/// The `current` value of the price record: the reference input that holds
/// the Settings `price_nft` (and nothing but ADA), with an inline
/// `SettingsDatum` whose `current` is a `PriceRecord`. A pending proposal
/// (`next`) is ignored. Fails when no such input exists (NP-18: a record
/// without the NFT is never read) or its value has another shape.
pub fn read(reference_inputs: List<Input>, price_nft: Asset) -> PriceRecord {
  expect Some(input) = list.find(
    reference_inputs,
    fn(i: Input) {
      assets.has_nft_strict(
        i.output.value,
        price_nft.policy_id,
        price_nft.asset_name,
      )
    },
  )
  expect InlineDatum(raw) = input.output.datum
  expect datum: SettingsDatum = raw
  expect record: PriceRecord = datum.current
  record
}

/// SM-T04, pure: `record` may price a Take whose validity range starts at
/// `lower`. Positive, observed no later than `lower` and at most
/// `max_price_age_ms` before it (EC-01), and inside
/// `[min_price, max_price]` compared as rationals (EC-02).
pub fn is_usable(
  record: PriceRecord,
  lower: Int,
  settings: ProtocolSettings,
) -> Bool {
  let positive = record.num > 0 && record.den > 0
  let observed = record.as_of <= lower
  let fresh = lower - record.as_of <= settings.max_price_age_ms
  let above_min = at_least(record, settings.min_price)
  let below_max = at_most(record, settings.max_price)
  and {
    positive?,
    observed?,
    fresh?,
    above_min?,
    below_max?,
  }
}

/// SM-T04: read the price and check it; fails unless it is usable. Returns
/// the record for the collateral formula.
pub fn fresh_price(
  reference_inputs: List<Input>,
  lower: Int,
  settings: ProtocolSettings,
) -> PriceRecord {
  let record = read(reference_inputs, settings.price_nft)
  expect is_usable(record, lower, settings)
  record
}

/// `num / den >= bound` with positive denominators (Settings admits only
/// positive fractions; `num`/`den` are checked positive above).
fn at_least(record: PriceRecord, bound: Fraction) -> Bool {
  record.num * bound.den >= bound.num * record.den
}

/// `num / den <= bound`.
fn at_most(record: PriceRecord, bound: Fraction) -> Bool {
  record.num * bound.den <= bound.num * record.den
}
