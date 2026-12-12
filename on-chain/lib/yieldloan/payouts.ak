//// SetPayouts: the lender side changes where rewards and proceeds go
//// (spec 4.1, UC3; checklist SM-P01 to SM-P04). Nothing else may change.
////
//// SM-P04 (security review SEC-01): on an Active position with a due date,
//// SetPayouts must end before the repay window opens. Otherwise the lender
//// side could spend the position again and again during
//// `[due - repay_window_ms, due + grace_ms)`, so every Repay the borrower
//// builds finds its input already spent, and then claim the collateral.

use cardano/transaction.{InlineDatum, Transaction}
use yieldloan/create
use yieldloan/guard.{require}
use yieldloan/position.{Position}
use yieldloan/time
use yieldloan/types.{Active, Ended, LoanTerms, Offer, PositionDatum}

/// Offer / Active / Ended -> the same, with new `rewards_to` and
/// `proceeds_to`.
pub fn validate(datum: PositionDatum, p: Position, tx: Transaction) -> Bool {
  let output = position.single_output(tx.outputs, p.policy)
  let new = when output.datum is {
    InlineDatum(data) -> {
      expect new: PositionDatum = data
      new
    }
    _ -> fail @"payouts: the datum is inline"
  }
  let wanted = position.terms_of(new)
  let terms = LoanTerms {
    ..position.terms_of(datum),
    rewards_to: wanted.rewards_to,
    proceeds_to: wanted.proceeds_to,
  }
  and {
    // SM-P01
    require(
      position.lender_present(tx.inputs, p),
      @"payouts: the lender token is present",
    ),
    require(
      position.mints_nothing(tx.mint, p.policy),
      @"payouts: nothing minted or burned",
    ),
    // SM-P02, NP-08
    require(
      new == with_terms(datum, terms),
      @"payouts: only the payouts change",
    ),
    require(output.address == p.output.address, @"payouts: same address"),
    require(output.value == p.output.value, @"payouts: same value"),
    require(output.reference_script == None, @"payouts: no reference script"),
    // SM-P03
    create.valid_payouts(terms, p.policy),
    // SM-P04 (SEC-01)
    before_repay_window(datum, tx),
  }
}

/// An Active position with a due date may change its payouts only in a
/// transaction whose validity ends at or before `due - repay_window_ms`.
/// Offer, Ended and a Renewable Active with no notice yet (Repay is not
/// possible there) are not limited.
fn before_repay_window(datum: PositionDatum, tx: Transaction) -> Bool {
  when datum is {
    Active { due: Some(due), clock, .. } ->
      require(
        time.finite_upper(
          tx.validity_range,
          @"payouts: a finite upper bound on a dated loan",
        ) <= due - clock.repay_window_ms,
        @"payouts: before the repay window opens",
      )
    _ -> True
  }
}

/// `datum` with its terms replaced, everything else unchanged.
fn with_terms(datum: PositionDatum, terms: LoanTerms) -> PositionDatum {
  when datum is {
    Offer { cycle, expires_at, .. } -> Offer { terms, cycle, expires_at }
    Active { cycle, collateral_lovelace, opened_at, due, clock, .. } ->
      Active { terms, cycle, collateral_lovelace, opened_at, due, clock }
    Ended { cycle, holds, .. } -> Ended { terms, cycle, holds }
  }
}
