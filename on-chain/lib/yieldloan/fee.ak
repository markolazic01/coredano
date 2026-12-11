//// Protocol fee. See `spec/yieldloan.md`, Fee.

use aiken/fuzz

/// Milliseconds in 365 days.
pub const year_ms = 31_536_000_000

/// Fee rates are in parts per million.
pub const ppm = 1_000_000

/// The fee a borrower pays when a loan opens, in units of the principal asset.
///
/// ```
/// fee = ceil(principal * (fee_fixed_ppm * year_ms + fee_per_year_ppm * duration_ms)
///            / (ppm * year_ms))
/// ```
///
/// The division rounds up, so the protocol is never underpaid. Every argument
/// must be zero or positive: the validator checks the loan terms when an offer
/// is created, and the Settings value check bounds the two rates. With both
/// rates at zero the fee is zero.
pub fn protocol_fee(
  principal: Int,
  duration_ms: Int,
  fee_fixed_ppm: Int,
  fee_per_year_ppm: Int,
) -> Int {
  let numerator = principal * (
    fee_fixed_ppm * year_ms + fee_per_year_ppm * duration_ms
  )
  let denominator = ppm * year_ms
  ( numerator + denominator - 1 ) / denominator
}

// ----------------------------------------------------------------------------
// Test vectors shared with the off-chain code: a principal of 10,000.000000
// (10,000,000,000 units) at the default rates, 500 ppm fixed and 9,500 ppm a
// year. The TypeScript fee function must return the same units for each row.

const vector_principal = 10_000_000_000

const default_fixed_ppm = 500

const default_per_year_ppm = 9_500

const minute_ms = 60_000

const day_ms = 86_400_000

fn default_fee(duration_ms: Int) -> Int {
  protocol_fee(
    vector_principal,
    duration_ms,
    default_fixed_ppm,
    default_per_year_ppm,
  )
}

test fee_vector_10_minutes() {
  default_fee(10 * minute_ms) == 5_001_808
}

test fee_vector_30_days() {
  default_fee(30 * day_ms) == 12_808_220
}

test fee_vector_60_days() {
  default_fee(60 * day_ms) == 20_616_439
}

test fee_vector_90_days() {
  default_fee(90 * day_ms) == 28_424_658
}

test fee_vector_180_days() {
  default_fee(180 * day_ms) == 51_849_316
}

test fee_vector_365_days() {
  default_fee(365 * day_ms) == 100_000_000
}

test fee_is_zero_when_both_rates_are_zero() {
  protocol_fee(vector_principal, 90 * day_ms, 0, 0) == 0
}

test fee_rounds_up_a_fraction_of_one_unit() {
  // 1 unit at 500 ppm is 0.0005 of a unit, which rounds up to 1.
  protocol_fee(1, 0, 500, 0) == 1
}

// ----------------------------------------------------------------------------
// Properties

fn any_principal() -> Fuzzer<Int> {
  fuzz.int_between(0, 1_000_000_000_000_000)
}

fn any_duration() -> Fuzzer<Int> {
  fuzz.int_between(0, 10 * year_ms)
}

fn any_rate() -> Fuzzer<Int> {
  fuzz.int_between(0, ppm)
}

/// The result is the exact ceiling: it covers the unrounded fee, and one unit
/// less would not.
test prop_fee_is_the_exact_ceiling(
  args via fuzz.tuple4(any_principal(), any_duration(), any_rate(), any_rate()),
) {
  let (principal, duration_ms, fixed, per_year) = args
  let fee = protocol_fee(principal, duration_ms, fixed, per_year)
  let numerator = principal * ( fixed * year_ms + per_year * duration_ms )
  let denominator = ppm * year_ms
  and {
    fee >= 0,
    fee * denominator >= numerator,
    ( fee - 1 ) * denominator < numerator || fee == 0,
  }
}

/// A longer term never costs less.
test prop_fee_never_falls_when_the_term_grows(
  args via fuzz.tuple5(
    any_principal(),
    any_duration(),
    any_duration(),
    any_rate(),
    any_rate(),
  ),
) {
  let (principal, duration_ms, extra_ms, fixed, per_year) = args
  protocol_fee(principal, duration_ms + extra_ms, fixed, per_year) >= protocol_fee(
    principal,
    duration_ms,
    fixed,
    per_year,
  )
}

/// Splitting one loan into two never lowers the total fee, so there is nothing
/// to gain from borrowing in pieces.
test prop_splitting_a_principal_never_lowers_the_fee(
  args via fuzz.tuple5(
    any_principal(),
    any_principal(),
    any_duration(),
    any_rate(),
    any_rate(),
  ),
) {
  let (a, b, duration_ms, fixed, per_year) = args
  protocol_fee(a, duration_ms, fixed, per_year) + protocol_fee(
    b,
    duration_ms,
    fixed,
    per_year,
  ) >= protocol_fee(a + b, duration_ms, fixed, per_year)
}
