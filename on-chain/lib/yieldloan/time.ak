//// The transaction's validity range, the only clock a script has. See
//// `spec/v1.md` 4.1 (Due date, Repay window) and `docs/v1/STATE_MACHINES.md`
//// diagram 1.2.
////
//// Every rule here works on half-open ranges `[lower, upper)`: the ledger
//// builds that shape from slots. A range written with an exclusive lower or an
//// inclusive upper bound is first normalised to it, so a rule can never be
//// widened by one millisecond through the bound flags.

use aiken/interval.{Finite, IntervalBound}
use cardano/transaction.{ValidityRange}
use yieldloan/guard.{require}

/// The first moment the transaction may be valid, when finite.
pub fn lower(range: ValidityRange) -> Option<Int> {
  when range.lower_bound is {
    IntervalBound { bound_type: Finite(t), is_inclusive: True } -> Some(t)
    IntervalBound { bound_type: Finite(t), is_inclusive: False } -> Some(t + 1)
    _ -> None
  }
}

/// The first moment after the transaction's validity (exclusive), when
/// finite. A loan opens at this moment (`opened_at`).
pub fn upper(range: ValidityRange) -> Option<Int> {
  when range.upper_bound is {
    IntervalBound { bound_type: Finite(t), is_inclusive: False } -> Some(t)
    IntervalBound { bound_type: Finite(t), is_inclusive: True } -> Some(t + 1)
    _ -> None
  }
}

/// The finite lower bound, or fail with `rule`.
pub fn finite_lower(range: ValidityRange, rule: String) -> Int {
  when lower(range) is {
    Some(t) -> t
    None -> fail rule
  }
}

/// The finite upper bound, or fail with `rule`.
pub fn finite_upper(range: ValidityRange, rule: String) -> Int {
  when upper(range) is {
    Some(t) -> t
    None -> fail rule
  }
}

/// Repayment of a loan due at `due` is allowed in
/// `[due - repay_window_ms, due + grace_ms)` (SM-R02).
pub fn in_repay_window(
  lower: Int,
  upper: Int,
  due: Int,
  repay_window_ms: Int,
  grace_ms: Int,
) -> Bool {
  lower >= due - repay_window_ms && upper <= due + grace_ms
}

/// Claiming a loan due at `due` is allowed from `due + grace_ms`, inclusive
/// (SM-D01). Together with `in_repay_window` there is no overlap and no gap.
pub fn claim_open(lower: Int, due: Int, grace_ms: Int) -> Bool {
  lower >= due + grace_ms
}

/// The due date notice sets on a Renewable loan (SM-N03): the first period end
/// `opened_at + k * term_ms`, `k >= 1`, at or after `upper + notice_ms`.
pub fn notice_due(
  opened_at: Int,
  term_ms: Int,
  upper: Int,
  notice_ms: Int,
) -> Int {
  expect require(term_ms > 0, @"time: the term is positive")
  let periods = ceil_div(upper + notice_ms - opened_at, term_ms)
  let k = if periods < 1 {
    1
  } else {
    periods
  }
  opened_at + k * term_ms
}

/// Integer division rounding up, for a positive `denominator`. `/` rounds
/// towards negative infinity, so negate twice.
pub fn ceil_div(numerator: Int, denominator: Int) -> Int {
  -(-numerator / denominator)
}

test ceil_div_rounds_up() {
  and {
    ceil_div(10, 5) == 2,
    ceil_div(11, 5) == 3,
    ceil_div(0, 5) == 0,
    ceil_div(-1, 5) == 0,
    ceil_div(-6, 5) == -1,
  }
}

test bounds_are_normalised_to_half_open() {
  let closed = interval.Interval {
    lower_bound: IntervalBound { bound_type: Finite(10), is_inclusive: False },
    upper_bound: IntervalBound { bound_type: Finite(20), is_inclusive: True },
  }
  and {
    lower(closed) == Some(11),
    upper(closed) == Some(21),
    lower(interval.everything) == None,
    upper(interval.everything) == None,
  }
}

test finite_lower_fails_on_an_open_range() fail {
  finite_lower(interval.everything, @"open") == 0
}

test finite_upper_fails_on_an_open_range() fail {
  finite_upper(interval.everything, @"open") == 0
}

test notice_due_fails_on_a_zero_term() fail {
  notice_due(0, 0, 10, 10) == 0
}
