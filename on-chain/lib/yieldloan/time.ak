//// Validity-range rules. See `spec/yieldloan.md`, Time.
////
//// A transaction's validity range is the only clock a script has. Each rule
//// below needs a finite bound: an infinite bound fails it.

use aiken/interval.{Finite, IntervalBound}
use cardano/transaction.{ValidityRange}
use yieldloan/types.{LoanTerms, ProtocolSettings}

/// Every moment of the range is at or after `t`.
pub fn starts_at_or_after(range: ValidityRange, t: Int) -> Bool {
  when range.lower_bound.bound_type is {
    Finite(lower) -> lower >= t
    _ -> False
  }
}

/// Every moment of the range is before `t`.
pub fn ends_before(range: ValidityRange, t: Int) -> Bool {
  when range.upper_bound.bound_type is {
    Finite(upper) ->
      if range.upper_bound.is_inclusive {
        upper < t
      } else {
        upper <= t
      }
    _ -> False
  }
}

/// The finite upper bound, which is when an accepted loan opens.
pub fn upper(range: ValidityRange) -> Option<Int> {
  bound(range.upper_bound)
}

/// The finite lower bound.
pub fn lower(range: ValidityRange) -> Option<Int> {
  bound(range.lower_bound)
}

fn bound(b: IntervalBound) -> Option<Int> {
  when b.bound_type is {
    Finite(t) -> Some(t)
    _ -> None
  }
}

/// `(repay_from, default_from)` of a loan opened at `opened_at`.
pub fn loan_window(
  opened_at: Int,
  terms: LoanTerms,
  settings: ProtocolSettings,
) -> (Int, Int) {
  let maturity = opened_at + terms.duration_ms
  (maturity - settings.repay_window_ms, maturity + settings.grace_ms)
}

/// A loan opens before its repay window, and the window is not empty: every
/// Active state has an exit (repay, then claim default). Settings are checked
/// for this when written, but they can change between offer and accept, so
/// accept checks it again (spec/yieldloan.md, Time).
pub fn is_ordered(opened_at: Int, repay_from: Int, default_from: Int) -> Bool {
  opened_at < repay_from && repay_from < default_from
}

test is_ordered_cases() {
  and {
    is_ordered(0, 1, 2),
    !is_ordered(1, 1, 2),
    !is_ordered(0, 2, 2),
    !is_ordered(0, 3, 2),
  }
}

test starts_at_or_after_cases() {
  and {
    starts_at_or_after(interval.after(10), 10),
    !starts_at_or_after(interval.after(9), 10),
    !starts_at_or_after(interval.everything, 10),
  }
}

test ends_before_cases() {
  and {
    ends_before(interval.before(9), 10),
    !ends_before(interval.before(10), 10),
    ends_before(interval.entirely_before(10), 10),
    !ends_before(interval.everything, 10),
  }
}

test bounds_of_an_infinite_range_are_none() {
  lower(interval.everything) == None && upper(interval.everything) == None
}
