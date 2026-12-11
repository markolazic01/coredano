//// Loan timing. See `spec/yieldloan.md`, Time.
////
//// All times are POSIX milliseconds. Checks read a transaction's validity
//// range, never a single "now": a rule holds only if it holds for every moment
//// the transaction could be included in a block.

use aiken/interval.{Finite, Interval}

/// The two moments stored in an active loan.
pub type Schedule {
  /// Start of the repayment window.
  repay_from: Int,
  /// Maturity plus grace. Repayment must happen before it; the lender may
  /// claim from it on.
  default_from: Int,
}

/// Compute a loan's schedule when it opens.
///
/// `maturity = opened_at + duration_ms`. The window opens `repay_window_ms`
/// before maturity and the loan defaults `grace_ms` after it. A window longer
/// than the term simply means the loan can be repaid from the start.
pub fn loan_schedule(
  opened_at: Int,
  duration_ms: Int,
  repay_window_ms: Int,
  grace_ms: Int,
) -> Schedule {
  let maturity = opened_at + duration_ms
  Schedule {
    repay_from: maturity - repay_window_ms,
    default_from: maturity + grace_ms,
  }
}

/// The moment a loan opens, taken from the accepting transaction's validity
/// range, or `None` if the range is not acceptable.
///
/// The range must have two finite bounds, be no wider than `max_validity_ms`
/// and end at or before `expires_at`. The loan opens at the upper bound, the
/// latest moment the transaction can land. Capping the width stops a borrower
/// from pushing the start of the term far into the future.
pub fn accept_opened_at(
  range: Interval,
  max_validity_ms: Int,
  expires_at: Int,
) -> Option<Int> {
  when (range.lower_bound.bound_type, range.upper_bound.bound_type) is {
    (Finite(low), Finite(high)) ->
      if low <= high && high - low <= max_validity_ms && high <= expires_at {
        Some(high)
      } else {
        None
      }
    _ -> None
  }
}

/// Repayment is allowed when the whole range lies inside the repayment window:
/// at or after `repay_from` and strictly before `default_from`.
pub fn can_repay(range: Interval, repay_from: Int, default_from: Int) -> Bool {
  interval.is_entirely_after(range, repay_from - 1) && interval.is_entirely_before(
    range,
    default_from,
  )
}

/// The lender may claim when the whole range lies at or after `default_from`.
pub fn can_claim_default(range: Interval, default_from: Int) -> Bool {
  interval.is_entirely_after(range, default_from - 1)
}

// ----------------------------------------------------------------------------
// Tests. A loan opened at 1,000,000 for 600,000 ms (ten minutes) with a
// 300,000 ms window and 120,000 ms of grace:
//   maturity 1,600,000 · repay_from 1,300,000 · default_from 1,720,000

const t_opened = 1_000_000

const t_repay_from = 1_300_000

const t_default_from = 1_720_000

test schedule_of_a_ten_minute_loan() {
  loan_schedule(t_opened, 600_000, 300_000, 120_000) == Schedule {
    repay_from: t_repay_from,
    default_from: t_default_from,
  }
}

test schedule_window_longer_than_the_term() {
  let schedule = loan_schedule(t_opened, 600_000, 900_000, 0)
  schedule.repay_from < t_opened && schedule.default_from == 1_600_000
}

// --- accept_opened_at

test accept_opens_at_the_upper_bound() {
  accept_opened_at(interval.between(900_000, 1_000_000), 180_000, 2_000_000) == Some(
    1_000_000,
  )
}

test accept_range_may_end_exactly_at_expiry() {
  accept_opened_at(interval.between(900_000, 1_000_000), 180_000, 1_000_000) == Some(
    1_000_000,
  )
}

test accept_rejects_a_range_ending_after_expiry() {
  accept_opened_at(interval.between(900_000, 1_000_001), 180_000, 1_000_000) == None
}

test accept_range_may_be_exactly_the_maximum_width() {
  accept_opened_at(interval.between(820_000, 1_000_000), 180_000, 2_000_000) == Some(
    1_000_000,
  )
}

test accept_rejects_a_range_wider_than_the_maximum() {
  accept_opened_at(interval.between(819_999, 1_000_000), 180_000, 2_000_000) == None
}

test accept_rejects_a_range_with_no_upper_bound() {
  accept_opened_at(interval.after(900_000), 180_000, 2_000_000) == None
}

test accept_rejects_a_range_with_no_lower_bound() {
  accept_opened_at(interval.before(1_000_000), 180_000, 2_000_000) == None
}

test accept_rejects_an_unbounded_range() {
  accept_opened_at(interval.everything, 180_000, 2_000_000) == None
}

// --- can_repay

test repay_allowed_inside_the_window() {
  can_repay(
    interval.between(t_repay_from, t_default_from - 1),
    t_repay_from,
    t_default_from,
  )
}

test repay_rejected_one_millisecond_before_the_window() {
  !can_repay(
    interval.between(t_repay_from - 1, t_repay_from + 60_000),
    t_repay_from,
    t_default_from,
  )
}

test repay_rejected_when_the_range_reaches_default() {
  !can_repay(
    interval.between(t_repay_from, t_default_from),
    t_repay_from,
    t_default_from,
  )
}

test repay_allowed_with_an_exclusive_end_at_default() {
  // An exclusive upper bound at default_from still ends before it.
  can_repay(
    interval.entirely_between(t_repay_from - 1, t_default_from),
    t_repay_from,
    t_default_from,
  )
}

test repay_rejected_with_no_upper_bound() {
  !can_repay(interval.after(t_repay_from), t_repay_from, t_default_from)
}

test repay_rejected_with_no_lower_bound() {
  !can_repay(interval.before(t_default_from - 1), t_repay_from, t_default_from)
}

// --- can_claim_default

test claim_allowed_from_default() {
  can_claim_default(interval.after(t_default_from), t_default_from)
}

test claim_rejected_one_millisecond_before_default() {
  !can_claim_default(interval.after(t_default_from - 1), t_default_from)
}

test claim_rejected_with_no_lower_bound() {
  !can_claim_default(interval.before(t_default_from + 60_000), t_default_from)
}

// Repay and claim can never both be valid for the same range.
test repay_and_claim_never_overlap() {
  let range = interval.between(t_default_from - 1, t_default_from)
  !can_repay(range, t_repay_from, t_default_from) && !can_claim_default(
    range,
    t_default_from,
  )
}
