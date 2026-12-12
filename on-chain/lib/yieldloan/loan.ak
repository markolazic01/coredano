//// Active-loan handlers: repay and claim default. See `spec/yieldloan.md`,
//// Transactions 4 and 5. Neither reads Settings (Invariant 7) and neither
//// needs a signature: the payouts go to addresses fixed in the datum.

use cardano/transaction.{Transaction}
use yieldloan/guard.{require}
use yieldloan/payout
use yieldloan/position.{Position}
use yieldloan/time
use yieldloan/types.{Active, PositionDatum}

/// Repay inside the window: the lender gets `repay_amount` and the reserve,
/// the borrower gets the collateral, and the NFT is burned.
pub fn repay(datum: PositionDatum, position: Position, tx: Transaction) -> Bool {
  when datum is {
    Active {
      terms,
      borrower_address,
      reserve_lovelace,
      repay_from,
      default_from,
    } -> and {
        require(
          time.starts_at_or_after(tx.validity_range, repay_from),
          @"repay: starts at or after repay_from",
        ),
        require(
          time.ends_before(tx.validity_range, default_from),
          @"repay: ends before default_from",
        ),
        require(
          position.is_only_script_input(tx.inputs, position.policy),
          @"repay: the only script input",
        ),
        require(
          position.burns_only(tx.mint, position),
          @"repay: the NFT is burned",
        ),
        require(
          payout.pays_lender(
            tx.outputs,
            terms.lender_address,
            position.name,
            terms.principal_asset,
            terms.repay_amount,
            reserve_lovelace,
          ),
          @"repay: the lender gets repay_amount and the reserve, tagged",
        ),
        require(
          payout.pays_borrower(
            tx.outputs,
            borrower_address,
            position.name,
            terms.collateral_lovelace,
          ),
          @"repay: the borrower gets the collateral",
        ),
      }
    _ -> fail @"repay: the position is not Active"
  }
}

/// Claim default from `default_from` on: the lender gets the collateral and
/// the reserve, and the NFT is burned.
pub fn claim_default(
  datum: PositionDatum,
  position: Position,
  tx: Transaction,
) -> Bool {
  when datum is {
    Active { terms, reserve_lovelace, default_from, .. } -> and {
        require(
          time.starts_at_or_after(tx.validity_range, default_from),
          @"claim default: starts at or after default_from",
        ),
        require(
          position.is_only_script_input(tx.inputs, position.policy),
          @"claim default: the only script input",
        ),
        require(
          position.burns_only(tx.mint, position),
          @"claim default: the NFT is burned",
        ),
        require(
          payout.pays_lender(
            tx.outputs,
            terms.lender_address,
            position.name,
            terms.principal_asset,
            0,
            terms.collateral_lovelace + reserve_lovelace,
          ),
          @"claim default: the lender gets collateral and reserve, tagged",
        ),
      }
    _ -> fail @"claim default: the position is not Active"
  }
}
