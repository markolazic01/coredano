//// Security review (step 3): repayment griefing through SetPayouts.
////
//// SetPayouts on an Active position reads no clock and accepts an unchanged
//// datum (`sm_p02_unchanged_passes`), so the lender side can spend the
//// position UTxO again and again during the repay window. Each spend moves
//// the UTxO, so every Repay the borrower builds against it is rejected
//// ("input already spent"); once `due + grace` passes the lender claims the
//// collateral (spec 4.1 ClaimDefault). The rule these tests pin: once the
//// repay window is open, only Repay and ClaimDefault may spend an Active
//// position, so SetPayouts on Active needs a finite upper bound at or before
//// `due - repay_window_ms` (checklist SM-P04).

use cardano/transaction.{Transaction}
use yieldloan/tests/fixtures.{
  active_datum, active_value, due, loan_address, payee, payouts_tx, range,
  repay_from, spend, terms,
} as f
use yieldloan/types.{LoanTerms, SetPayouts}

fn set_active_payouts(lower: Int, upper: Int, change: Bool) -> Bool {
  let t = terms()
  let after = if change {
    active_datum(LoanTerms { ..t, proceeds_to: Some(payee()) }, 0)
  } else {
    active_datum(t, 0)
  }
  spend(
    active_datum(t, 0),
    SetPayouts,
    Transaction {
      ..payouts_tx(loan_address(), active_value(), active_datum(t, 0), after),
      validity_range: range(lower, upper),
    },
  )
}

// Before the window opens, the lender may still change the payouts.
test sm_p04_sec_01_set_payouts_on_active_before_the_window_passes() {
  set_active_payouts(repay_from - 60_000, repay_from, True)
}

// Inside the repay window an unchanged SetPayouts only serves to move the
// UTxO out from under the borrower's Repay. Red before the SM-P04 fix.
test sm_p04_sec_01_noop_set_payouts_inside_the_repay_window_fails() fail {
  set_active_payouts(repay_from, repay_from + 30_000, False)
}

// Changing proceeds_to inside the window also invalidates a Repay the
// borrower already built (its tagged payout goes to the old address).
test sm_p04_sec_01_set_payouts_inside_the_repay_window_fails() fail {
  set_active_payouts(repay_from, repay_from + 30_000, True)
}

// In grace, the same spam keeps the borrower out until the claim opens.
test sm_p04_sec_01_set_payouts_in_grace_fails() fail {
  set_active_payouts(due, due + 30_000, False)
}

// With no validity range at all the lender's spam needs no clock either.
test sm_p04_sec_01_set_payouts_on_active_without_a_range_fails() fail {
  let t = terms()
  spend(
    active_datum(t, 0),
    SetPayouts,
    payouts_tx(
      loan_address(),
      active_value(),
      active_datum(t, 0),
      active_datum(t, 0),
    ),
  )
}
