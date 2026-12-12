//// Take: a borrower takes an offer (spec 4.1 and 4.3, UC2; checklist SM-T01
//// to SM-T09).

use cardano/assets
use cardano/transaction.{Transaction}
use yieldloan/guard.{require}
use yieldloan/ids
use yieldloan/payout
use yieldloan/position.{Position}
use yieldloan/settings
use yieldloan/time
use yieldloan/types.{
  Active, Asset, Offer, PositionDatum, Renewable, StakeTemplate,
}

/// Offer -> Active.
pub fn validate(
  settings_nft: Asset,
  template: StakeTemplate,
  datum: PositionDatum,
  p: Position,
  tx: Transaction,
) -> Bool {
  when datum is {
    // SM-T01
    Offer { terms, cycle, expires_at } -> {
      // SM-T03
      let settings = settings.read_open(tx.reference_inputs, settings_nft)
      // SM-T02
      let lower = time.finite_lower(tx.validity_range, @"take: finite lower")
      let upper = time.finite_upper(tx.validity_range, @"take: finite upper")
      // SM-T04
      let price = settings.read_price(tx.reference_inputs, settings, lower)
      // SM-T05
      let collateral = settings.collateral(terms, price)
      let clock = settings.clock(settings)
      let reserve = assets.lovelace_of(p.output.value)
      let due = when terms.end is {
        Renewable -> None
        _ -> Some(upper + terms.term_ms)
      }
      let active = Active {
        terms,
        cycle,
        collateral_lovelace: collateral,
        opened_at: upper,
        due,
        clock,
      }
      let fee = settings.protocol_fee(settings, terms)
      and {
        require(upper <= expires_at, @"take: before expires_at"),
        require(
          upper - lower <= settings.max_validity_ms,
          @"take: validity range at most max_validity_ms",
        ),
        // The loan opens before its repay window (SM-G07), even if Settings
        // changed since the offer was created.
        require(
          terms.term_ms > clock.repay_window_ms,
          @"take: the term is longer than the repay window",
        ),
        // SM-T06, NP-01, NP-02
        require(
          position.mints_exactly(
            tx.mint,
            p.policy,
            [Pair(ids.borrower_name(p.id, cycle), 1)],
          ),
          @"take: mints exactly the borrower token of this cycle",
        ),
        // SM-T07
        position.is_output(
          position.single_output(tx.outputs, p.policy),
          ids.loan_address(p.policy, ids.stake_hash(template, p.policy, p.id)),
          active,
          position.tokens(p.policy, p.id, terms.principal_asset, 0),
          collateral + reserve,
        ),
        // SM-T08
        require(
          fee <= 0 || payout.pays_asset(
            tx.outputs,
            settings.treasury_address,
            p.id,
            terms.principal_asset,
            fee,
          ) && payout.no_withdrawal(
            tx.withdrawals,
            ids.stake_hash(template, p.policy, p.id),
          ),
          @"take: the open fee is paid to the treasury, tagged",
        ),
      }
    }
    _ -> fail @"take: the position is not an Offer"
  }
}
