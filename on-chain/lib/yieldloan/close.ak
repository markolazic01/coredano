//// Close: the lender side ends the position and takes everything left
//// (spec 4.1, UC8; checklist SM-X01 to SM-X04). The stake script is
//// deregistered in the same transaction; the stake script itself requires
//// the whole reward balance to be withdrawn first (spec 4.2).

use cardano/transaction.{Transaction}
use yieldloan/certs
use yieldloan/guard.{require}
use yieldloan/ids
use yieldloan/position.{Position}
use yieldloan/types.{Active, PositionDatum, StakeTemplate}

/// Offer / Ended -> gone.
pub fn validate(
  template: StakeTemplate,
  datum: PositionDatum,
  p: Position,
  tx: Transaction,
) -> Bool {
  when datum is {
    // SM-X01
    Active { .. } -> fail @"close: an Active loan cannot be closed"
    _ -> and {
        // SM-X02. Burning the lender token already needs it in a spent input
        // (value preservation); the explicit check keeps the rule visible.
        require(
          position.lender_present(tx.inputs, p),
          @"close: the lender token is present",
        ),
        require(
          position.mints_exactly(
            tx.mint,
            p.policy,
            [Pair(ids.state_name(p.id), -1), Pair(ids.lender_name(p.id), -1)],
          ),
          @"close: burns exactly the state and lender tokens",
        ),
        require(
          position.no_output(tx.outputs, p.policy),
          @"close: nothing stays at the loan script",
        ),
        // SM-X03
        require(
          certs.deregisters(
            tx.certificates,
            ids.stake_hash(template, p.policy, p.id),
          ),
          @"close: deregisters the position's stake script",
        ),
      }
  }
}
