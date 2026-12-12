# YieldLoan pool (`ylpool`)

Status: roadmap, after v1 ([`v1.md`](v1.md) section 9: "the pooled vault" is a
non-goal). Written for the stage 1 design; it would lend through v1 offers.

## Overview

Many lenders deposit USDCx into one pool and receive pool shares (ylUSD). The
pool lends through the **unchanged P2P validator**: a curator posts ordinary
YieldLoan offers whose lender is the pool. Borrowers accept them like any other
offer, so pool offers and P2P offers sit in one offer book and borrowers never
touch the pool UTxO.

Every pool-funded loan names the pool's own script as `lender_stake`, so the
staking rewards of all its collateral accrue to one reward account that anyone
can harvest into the pool.

The pool never reads a price to stay solvent. Its value counts only USDCx:

```
NAV = USDCx held by the pool + outstanding principal of open pool loans
```

ADA in the pool, from harvested rewards or from defaults, counts as zero until
it is sold for USDCx. Price enters only as bounds that governance sets.

Expected lender yield, from the council model at 80% utilization: about 5.0%
a year at 30% LTV, 4.2% at 35% and 3.4% at 40%. Aave USDC supply pays 3.3%.
These numbers need a backtest on 2017 to 2026 ADA prices before they are
quoted.

## Actors

| Actor     | Role                                                                     |
|-----------|--------------------------------------------------------------------------|
| Depositor | Deposits USDCx for shares, redeems shares for USDCx.                     |
| Curator   | Posts and cancels the pool's offers, sells the pool's ADA within bounds. |
| Governor  | Sets the pool's bounds. At the hackathon, the same two people.           |
| Keeper    | Anyone. Harvests rewards, sweeps repayments, cancels expired offers.    |

## Assets

- **Pool NFT**: marks the one authentic pool state UTxO.
- **ylUSD**: the pool share token, minted by the same script.
- **USDCx**: the only token lent and the only one counted in NAV.
- **ADA**: borrowers' collateral, harvested rewards, and the ADA bucket of
  defaulted collateral waiting to be sold.

## Validator `ylpool`

One Plutus V3 script with `spend`, `mint`, `withdraw` and `publish` handlers.
Its hash `P` is the pool's payment credential, stake credential and the ylUSD
policy id. The pool address is `Script(P)` for both payment and stake.

Parameters: `yieldloan_hash`, the YieldLoan script hash; `settings_policy` and
`settings_token_name`, the ContractsLibrary Settings NFT that holds `PoolParams`;
`seed`, the UTxO spent to mint the pool NFT.

### Pool datum

| Field                   | Meaning                                                           |
|-------------------------|-------------------------------------------------------------------|
| `curator`               | Credential that may post offers and sell ADA.                     |
| `total_shares`          | ylUSD in circulation, including 1,000 dead shares.                |
| `outstanding_principal` | Sum of principal in open pool offers and loans.                   |
| `open_positions`        | List of (position name, principal, repay amount, collateral).     |
| `recovery`              | True after a default until the ADA bucket is sold.                |
| `epoch_start`, `epoch_originated` | Principal posted in the current epoch, for the cap.     |

`open_positions` is a list bounded by `max_open_positions`. It is enough for a
hackathon pool. A larger pool needs a trie or one receipt UTxO per loan.

### Pool parameters (`PoolParams`, in Settings)

| Parameter                 | Recommended          | Why                                                   |
|---------------------------|----------------------|-------------------------------------------------------|
| `term_ms`                 | 30 days              | Term is the main lever on crash losses.               |
| `repay_window_ms`, `grace_ms` | 3 days each      | Copied from YieldLoan Settings.                       |
| `min_lovelace_per_unit`   | LTV of 35% by default; floor at 45% | Hard cap on curator mistakes. Governance resets it weekly. |
| `offer_ttl_ms`            | 6 hours              | ADA moves about 3.8% a day; longer quotes are a free option. |
| `max_offer_ppm`           | 100,000 (10% of NAV) | Bounds one loan's share of the pool.                  |
| `epoch_cap_ppm`           | 100,000 (10% of NAV) | Bounds new lending per epoch if the curator key leaks. |
| `idle_ppm`                | 150,000 (15%)        | Cash kept for redemptions.                            |
| `instant_redeem_ppm`      | 50,000 (5% a day)    | Above this, redemptions wait for loans to close.      |
| `reserve_ppm`             | 100,000 (10%)        | Share of income kept: half treasury, half first loss. |
| `min_usdcx_per_ada`       | set weekly           | Lowest price the curator may sell ADA at.             |
| `keeper_tip_ppm`, `max_keeper_tip` | 0.5%, 5 ADA | Pays whoever harvests.                                |
| `max_open_positions`      | 100                  | Bounds the datum.                                     |

Premium guidance for the curator, from the council: 0% a year at 30% LTV, 1% at
35%, 2% at 40%, plus 2% scaled up above 80% utilization. No pool offers above
45% LTV. Stop posting when 30-day ADA volatility is above 110%.

## Transactions

All transactions that change the pool spend the pool UTxO and recreate it with
the pool NFT and an updated datum.

### 1. Deposit (anyone)

- Not in `recovery`.
- `shares = floor(amount * total_shares / NAV)`, minted to the depositor.
- The pool's USDCx grows by `amount`.

### 2. Redeem (anyone holding ylUSD)

- Burns `shares`; pays `floor(shares * NAV / total_shares)` USDCx.
- Paid only from cash, and at most `instant_redeem_ppm` of NAV a day. Larger
  redemptions wait until loans repay; the worst case is one term plus grace,
  about 33 days. This bounds the time to cash, not its value.

### 3. Post offer (curator)

Runs together with YieldLoan's `MintPosition`.

- The curator authorises.
- The new offer has `lender_address` = pool address and
  `lender_stake = Script(P)`, `duration_ms = term_ms`, and
  `expires_at <= now + offer_ttl_ms`.
- `collateral_lovelace >= principal_amount * min_lovelace_per_unit`.
- `principal_amount <= max_offer_ppm` of NAV, and the epoch's total stays under
  `epoch_cap_ppm`.
- After posting, cash stays at least `idle_ppm` of NAV.
- `outstanding_principal` grows by the principal; the position is added to
  `open_positions`.

### 4. Cancel offer (curator, or anyone once expired)

Runs together with YieldLoan's `CancelOffer`, which the pool authorises by
running in the same transaction.

- The principal returns to the pool; the position leaves `open_positions`;
  `outstanding_principal` falls by the principal.

### 5. Sweep (anyone)

Collects payouts that YieldLoan sent to the pool address. Each carries the
position name as its tag.

- **Repayment**: the tagged output holds at least the position's repay amount
  in USDCx. The position leaves `open_positions`; the principal leaves
  `outstanding_principal`; the premium is income.
- **Default**: the tagged output holds at least the position's collateral in
  lovelace. The position leaves `open_positions`; the principal leaves
  `outstanding_principal`, a loss to NAV until the ADA is sold; `recovery`
  turns on.
- Value checks make fake tags harmless: someone who pays a loan's full amount
  to the pool has only given the pool money.

### 6. Harvest rewards (anyone)

The `withdraw` handler of `P` runs. The full reward balance, minus the keeper
tip, goes into the pool UTxO. It counts as ADA, at zero, until sold.

### 7. Sell ADA (curator)

- The curator authorises and pays in at least `lovelace * min_usdcx_per_ada`
  USDCx for the ADA taken out.
- `reserve_ppm` of the income is set aside: half to the treasury, half to the
  first-loss buffer.
- When no defaulted ADA is left, `recovery` turns off.

This is a trusted step bounded by a floor price. Selling through DEX limit
orders is v2.

### 8. Publish

Register `P`, delegate it to a stake pool chosen by governance, and delegate
its vote to Always Abstain. Same rules as the reward router.

## Invariants

1. NAV counts only USDCx and outstanding principal; ADA is never priced inside
   the pool.
2. Shares are minted and burned only at NAV, rounding in the pool's favour.
   1,000 dead shares are minted at creation.
3. Every pool loan's collateral is staked to `P`, and every harvest goes to the
   pool.
4. No offer exceeds the LTV floor, the size cap or the epoch cap.
5. Deposits are paused while defaulted ADA is unsold, so no one buys shares at a
   NAV that is about to rise.
6. Existing loans never depend on the curator: repay, claim default, sweep and
   harvest need no curator signature.

## Known limits and roadmap

- **Pooling does not spread the risk.** Every loan is a bet against an ADA
  crash, so defaults arrive together. Short terms, low LTV, the caps and the
  first-loss buffer are the protection.
- **Demand.** A pool does not create borrowers. At 50% utilization the pool
  yields about 3.1% a year, below Aave.
- **Curator trust.** The curator posts offers and sells ADA within bounds. At
  the hackathon the curator and the governor are the same team; say so.
- **USDCx bridge.** Circle, IOG and Midgard can pause the USDCx bridge.
- **v2:** senior and junior shares; Roll (repay and re-borrow in one
  transaction); a FIFO redemption queue; DEX limit-order sales; a KYC allowlist
  flag using CIP-113 credentials.
- **Later:** an idle-cash strategy in a tokenized T-bill, once a regulated one
  exists on Cardano (none does in Dec 2026); the pool buying P2P positions to
  give P2P lenders an early exit.
