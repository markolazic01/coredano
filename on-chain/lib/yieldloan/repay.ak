//// Repay: the borrower side pays the principal back inside the repay window
//// (spec 4.1, UC4 and UC5; checklist SM-R01 to SM-R08).
////
//// Three outcomes, in this order:
//// 1. `KeepLending { until }` and upper bound < `until`: a fresh Offer
////    (cycle + 1, `expires_at = until`) holding the principal (SM-R04).
//// 2. Otherwise, `proceeds_to = Some(a)`: the principal goes to `a`, tagged;
////    the position is `Ended { Nothing }` (SM-R05).
//// 3. Otherwise: `Ended { Proceeds }` holding the principal (SM-R06).
////
//// The collateral leaves to wherever the borrower side sends it (SM-R08).

use cardano/assets
use cardano/transaction.{Transaction}
use yieldloan/certs
use yieldloan/guard.{require}
use yieldloan/ids
use yieldloan/payout
use yieldloan/position.{Position}
use yieldloan/time
use yieldloan/types.{
  Active, Ended, KeepLending, Nothing, Offer, PositionDatum, Proceeds,
  StakeTemplate,
}

/// Active -> Offer (KeepLending, before `until`) or Ended.
pub fn validate(
  template: StakeTemplate,
  datum: PositionDatum,
  p: Position,
  tx: Transaction,
) -> Bool {
  when datum is {
    // SM-R01
    Active { terms, cycle, collateral_lovelace, due: Some(due), clock, .. } -> {
      let lower = time.finite_lower(tx.validity_range, @"repay: finite lower")
      let upper = time.finite_upper(tx.validity_range, @"repay: finite upper")
      let stake = ids.stake_hash(template, p.policy, p.id)
      let reserve = assets.lovelace_of(p.output.value) - collateral_lovelace
      let output = position.single_output(tx.outputs, p.policy)
      let principal = terms.principal_asset
      let reposts = when terms.end is {
        KeepLending { until } -> upper < until
        _ -> False
      }
      let outcome = if reposts {
        // SM-R04, NP-10
        expect KeepLending { until } = terms.end
        position.is_output(
          output,
          ids.offer_address(p.policy),
          Offer { terms, cycle: cycle + 1, expires_at: until },
          position.tokens(p.policy, p.id, principal, terms.principal_amount),
          reserve,
        )
      } else {
        when terms.proceeds_to is {
          // SM-R05
          Some(to) -> and {
              require(
                payout.pays_asset(
                  tx.outputs,
                  to,
                  p.id,
                  principal,
                  terms.principal_amount,
                ),
                @"repay: the principal is paid to proceeds_to, tagged",
              ),
              // NP-13
              require(
                payout.no_withdrawal(tx.withdrawals, stake),
                @"repay: no reward withdrawal beside a tagged payout",
              ),
              position.is_output(
                output,
                ids.loan_address(p.policy, stake),
                Ended { terms, cycle, holds: Nothing },
                position.tokens(p.policy, p.id, principal, 0),
                reserve,
              ),
            }
          // SM-R06
          None ->
            position.is_output(
              output,
              ids.loan_address(p.policy, stake),
              Ended { terms, cycle, holds: Proceeds },
              position.tokens(p.policy, p.id, principal, terms.principal_amount),
              reserve,
            )
        }
      }
      and {
        // SM-R02, NP-03
        require(
          time.in_repay_window(
            lower,
            upper,
            due,
            clock.repay_window_ms,
            clock.grace_ms,
          ),
          @"repay: inside the repay window",
        ),
        // SM-R03, NP-04, NP-05
        require(
          position.mints_exactly(
            tx.mint,
            p.policy,
            [Pair(ids.borrower_name(p.id, cycle), -1)],
          ),
          @"repay: burns exactly the borrower token of this cycle",
        ),
        // SM-R07
        require(
          certs.resets_vote(tx.certificates, stake),
          @"repay: resets the stake script's vote to AlwaysAbstain",
        ),
        outcome,
      }
    }
    Active { due: None, .. } ->
      fail @"repay: no due date yet (give notice first)"
    _ -> fail @"repay: the position is not Active"
  }
}
