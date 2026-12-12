# YieldLoan protocol

The protocol reference for YieldLoan v1. The product, the full rules and the use cases are in [`v1.md`](v1.md), which wins if this page and it ever disagree. Exact data shapes and transaction shapes: `docs/v1/INTERFACES.md`. Every rule as a test checklist: `docs/v1/STATE_MACHINES.md`.

## Overview

YieldLoan is a peer to peer loan of a stablecoin against ADA. The lender earns the staking rewards of the borrower's collateral instead of cash interest. There is no interest paid in cash, no liquidation and no early repayment.

1. A lender posts an **offer**: an amount of the stablecoin, a collateral ratio, a term and what happens at the end of the term.
2. A borrower **takes** it: locks ADA worth `ratio × amount` at the protocol's published price and receives the stablecoin.
3. While the loan runs the locked ADA is staked to a stake script of its own. 90% of the rewards go to the lender side and 10% to the protocol treasury. The lender side picks the stake pool; the borrower side picks the DRep (the vote).
4. At the end of the term the borrower side **repays** the same amount and takes the ADA back, or after the grace period the lender side **claims** the ADA.
5. Each side of a loan is a **token**. Whoever holds it holds that side, and can sell or transfer it.

The price is read only when an offer is taken, to size the collateral. A running loan never reads it again: nothing can liquidate it.

## Actors

| Actor | Role |
|---|---|
| Lender side | Holder of the lender token. Posts the offer, picks the pool, collects rewards, claims after a default, changes payouts, closes the position. |
| Borrower side | Holder of the current borrower token. Takes the offer, picks the DRep, repays, gives notice on a renewable loan. |
| Anyone (keeper) | Withdraws rewards and claims defaults for positions whose payout address is fixed in the datum (`rewards_to` / `proceeds_to = Some(a)`). |
| Protocol admin | An M-of-N admin script. Publishes the ADA price and changes Settings (bounds, treasury, pause). Pausing stops only new offers and new loans. |

## Assets

| Asset | Name | Lifetime |
|---|---|---|
| State token | `0x00 ++ position_id` under the loan policy | Minted at Create, always at the loan script, burned at Close. Identifies the position UTxO. |
| Lender token | `0x01 ++ position_id` | Minted at Create, burned at Close. Freely transferable. |
| Borrower token | `0x02 ++ blake2b_224(position_id ++ cbor(cycle))` | Minted at Take, burned at Repay. A new name per loan, so an old token never acts on a later loan. After a default it stays in the wallet, inert. |
| Principal | The one stablecoin named in Settings | Lent and repaid in the same amount. |
| Collateral | Lovelace | Locked while a loan is active, staked to the position's stake script. |
| Settings NFT, price NFT | ContractsLibrary Settings instances | Identify the Settings and the price record UTxOs. |

`position_id = blake2b_224(cbor(seed))`, where `seed` is an output reference spent by Create.

## Validators

| Validator | Parameters | Role |
|---|---|---|
| `yieldloan` (mint + spend) | Settings NFT, stake script template | The position UTxO and its three tokens (v1.md 4.1). |
| `stake` (publish + withdraw), one instance per position | Settings NFT, loan policy, position id | The collateral's stake credential: who may register, delegate the pool, delegate the vote, withdraw and deregister (v1.md 4.2). |
| `price` (ContractsLibrary Settings) | seed, admin, token name, apply delay | `PriceRecord { num, den, as_of }`: 1 ADA = `num / den` principal units (v1.md 4.3). |
| `settings` (ContractsLibrary Settings) | seed, admin, token name, apply delay | `ProtocolSettings`, the stage 1 fields plus the v1 additions (v1.md 4.4). |
| `admin` (withdraw-zero) | members, threshold | M-of-N authority for propose and apply on Settings and price. |

The loan validator computes each position's stake script hash from a template (v1.md section 12), so a loan can only ever be staked to its own stake script.

## Position state machine

```
Create ──► Offer ──Take──► Active ──Repay (KeepLending, before until)──► Offer (cycle + 1)
             │               │  ├──Repay (otherwise) / ClaimDefault──► Ended ──Close──► gone
             └──Close──► gone  └──GiveNotice (Renewable) / SetPayouts──► Active
SetPayouts: Offer, Active or Ended, lender side, payout fields only.
```

| Datum | Holds |
|---|---|
| `Offer { terms, cycle, expires_at }` | principal + reserve, at the loan script's enterprise address |
| `Active { terms, cycle, collateral_lovelace, opened_at, due, clock }` | collateral + reserve, staked to the position's stake script |
| `Ended { terms, cycle, holds }` | reserve, plus the repaid principal or the claimed collateral when no payout address was set |

`LoanTerms`: `principal_asset`, `principal_amount`, `ratio_bps`, `min_collateral_lovelace`, `term_ms`, `end` (`PayBack` / `KeepLending { until }` / `Renewable`), `rewards_to`, `proceeds_to`. `clock`: the repay window, grace and notice lengths, copied from Settings at Take.

Transactions and who may submit them: v1.md section 4.1 (table "Transitions") and `docs/v1/INTERFACES.md` section 1.6.

## Time

- `opened_at` is the Take's validity upper bound. `due = opened_at + term_ms` for `PayBack` and `KeepLending`; `None` for `Renewable` until notice.
- Repay window: `[due − repay_window_ms, due + grace_ms)`. No repayment outside it, none at all while `due = None`.
- Claim: from `due + grace_ms`, inclusive. Repay and claim never overlap and leave no gap.
- Renewable: period k ends at `opened_at + k × term_ms`. GiveNotice sets `due` to the first period end at or after `upper bound + notice_ms`.
- Take: the price is at most `max_price_age_ms` old at the transaction's lower bound, and the validity range is at most `max_validity_ms` wide.

## Collateral

```
collateral = max(min_collateral_lovelace, ceil(principal_amount × ratio_bps × 1_000_000 × den / (10_000 × num)))
```

## Money

- The open fee exists on-chain (`fee_fixed_ppm`, `fee_per_year_ppm`) and is 0 in every deployment. The borrower pays nothing.
- Every reward withdrawal pays at least `treasury_share_bps` (10%) of the amount to the Settings treasury, tagged with the stake script hash. The rest goes to the lender side, or to `rewards_to` tagged with the position id.
- Payouts to `proceeds_to` / `rewards_to` carry the position id as inline datum, so one output can never satisfy two positions.

## Invariants

1. Every position has exactly one state token, always at the loan script, until Close burns it.
2. An Active position always has a borrower token minted for its cycle; only that token can repay it, and repaying burns it.
3. The lender side cannot take the collateral before `due + grace_ms`; the borrower side cannot take it without paying back `principal_amount` in the same transaction.
4. Terms never change after Create, except `rewards_to` and `proceeds_to` by the lender side. The collateral amount, the cycle and the dates of a running loan never change, including by the Settings admin.
5. The collateral is always staked to the position's own stake script. The lender side controls the pool and the rewards; the borrower side controls the vote. Neither can use the other's right.
6. Every reward withdrawal pays the treasury share.
7. Pausing or changing Settings never blocks Repay, ClaimDefault, GiveNotice, SetPayouts, Close, withdrawals or delegation changes.
8. Nothing but the state token, the principal asset and lovelace ever sits in a position UTxO, and it never carries a reference script.

## Known limits

- A borrower who misses the grace period loses the whole collateral, even when it is worth far more than the debt. The app shows the dates and the risk label before signing.
- The price is published by the protocol admin (median of public sources). A wrong price affects only the collateral of loans taken while it is live, inside the Settings bounds `[min_price, max_price]` and only while it is fresh.
- Staking rewards arrive about two epochs after they are earned, so some arrive after a loan ends; Close withdraws whatever is there, and the app suggests waiting for the trailing rewards.
- After a default the claimed collateral that stays at the position keeps the defaulted borrower's DRep until Close (v1.md section 12).
- A custom `rewards_to` / `proceeds_to` keeps paying the old address after the lender token is sold, until the new holder changes it.

## Roadmap

Early repayment, a marketplace for the side tokens, splitting principal and yield into separate tokens, and Pyth prices are out of v1 (v1.md section 9). The reward router ([`reward-router.md`](reward-router.md)) and the pooled vault ([`ylpool.md`](ylpool.md)) are drafts for after v1; the v1 stake script already does the router's job for each position.
