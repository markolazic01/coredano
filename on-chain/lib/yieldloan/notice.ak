//// GiveNotice: either side ends a Renewable loan at a period end (spec 4.1,
//// UC6; checklist SM-N01 to SM-N03). Periods are counted lazily: period k
//// ends at `opened_at + k * term_ms`, and no transaction renews a loan.

use cardano/transaction.{InlineDatum, Transaction}
use yieldloan/guard.{require}
use yieldloan/ids
use yieldloan/position.{Position}
use yieldloan/time
use yieldloan/types.{Active, PositionDatum, Renewable}

/// Active (Renewable, `due = None`) -> Active with `due` set.
pub fn validate(datum: PositionDatum, p: Position, tx: Transaction) -> Bool {
  when datum is {
    // SM-N01, NP-09
    Active { terms, cycle, collateral_lovelace, opened_at, due: None, clock } ->
      if terms.end == Renewable {
        let upper = time.finite_upper(
          tx.validity_range,
          @"notice: finite upper",
        )
        let output = position.single_output(tx.outputs, p.policy)
        let due = time.notice_due(
          opened_at,
          terms.term_ms,
          upper,
          clock.notice_ms,
        )
        and {
          // SM-N02
          require(
            position.lender_present(tx.inputs, p) || position.holds(
              tx.inputs,
              p.policy,
              ids.borrower_name(p.id, cycle),
            ),
            @"notice: the lender or the current borrower token is present",
          ),
          require(
            position.mints_nothing(tx.mint, p.policy),
            @"notice: nothing minted or burned",
          ),
          // SM-N03, NP-08
          require(output.address == p.output.address, @"notice: same address"),
          require(output.value == p.output.value, @"notice: same value"),
          require(
            output.datum == InlineDatum(
              Active {
                terms,
                cycle,
                collateral_lovelace,
                opened_at,
                due: Some(due),
                clock,
              },
            ),
            @"notice: only due changes, to the first period end after notice",
          ),
          require(
            output.reference_script == None,
            @"notice: no reference script",
          ),
        }
      } else {
        fail @"notice: only a Renewable loan takes notice"
      }
    Active { terms, due: Some(_), .. } ->
      if terms.end == Renewable {
        fail @"notice: notice was already given"
      } else {
        fail @"notice: only a Renewable loan takes notice"
      }
    _ -> fail @"notice: the position is not Active"
  }
}
