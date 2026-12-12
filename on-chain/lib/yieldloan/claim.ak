//// ClaimDefault: the borrower side missed the window, the lender side takes
//// the collateral (spec 4.1, UC7; checklist SM-D01 to SM-D04).
////
//// The borrower token stays where it is: its name is unique to this cycle,
//// so it can never act on the position again (inert).

use cardano/assets
use cardano/transaction.{Transaction}
use yieldloan/guard.{require}
use yieldloan/ids
use yieldloan/payout
use yieldloan/position.{Position}
use yieldloan/time
use yieldloan/types.{
  Active, Collateral, Ended, Nothing, PositionDatum, StakeTemplate,
}

/// Active -> Ended, at or after `due + grace_ms`.
pub fn validate(
  template: StakeTemplate,
  datum: PositionDatum,
  p: Position,
  tx: Transaction,
) -> Bool {
  when datum is {
    // SM-D01, NP-06
    Active { terms, cycle, collateral_lovelace, due: Some(due), clock, .. } -> {
      let lower = time.finite_lower(tx.validity_range, @"claim: finite lower")
      let output = position.single_output(tx.outputs, p.policy)
      let state = position.tokens(p.policy, p.id, terms.principal_asset, 0)
      let lovelace = assets.lovelace_of(p.output.value)
      let outcome = when terms.proceeds_to is {
        // SM-D03: anyone; the collateral goes to `a`, tagged.
        Some(to) -> and {
            require(
              payout.pays_lovelace(tx.outputs, to, p.id, collateral_lovelace),
              @"claim: the collateral is paid to proceeds_to, tagged",
            ),
            // NP-13
            require(
              payout.no_withdrawal(
                tx.withdrawals,
                ids.stake_hash(template, p.policy, p.id),
              ),
              @"claim: no reward withdrawal beside a tagged payout",
            ),
            position.is_output(
              output,
              p.output.address,
              Ended { terms, cycle, holds: Nothing },
              state,
              lovelace - collateral_lovelace,
            ),
          }
        // SM-D02: the lender side; the collateral stays at the position.
        None -> and {
            require(
              position.lender_present(tx.inputs, p),
              @"claim: the lender token is present",
            ),
            position.is_output(
              output,
              p.output.address,
              Ended { terms, cycle, holds: Collateral },
              state,
              lovelace,
            ),
          }
      }
      and {
        require(
          time.claim_open(lower, due, clock.grace_ms),
          @"claim: at or after due + grace",
        ),
        // SM-D04
        require(
          position.mints_nothing(tx.mint, p.policy),
          @"claim: nothing minted or burned",
        ),
        outcome,
      }
    }
    // NP-07
    Active { due: None, .. } ->
      fail @"claim: no due date (Renewable, no notice)"
    _ -> fail @"claim: the position is not Active"
  }
}
