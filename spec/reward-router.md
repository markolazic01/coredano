# Reward router

Status: roadmap, after v1 ([`v1.md`](v1.md) section 9). Written for the stage 1 design, where the lender supplied a stake credential; v1 gives each position its own stake script (`yieldloan.md`, Validators), which already splits rewards between the lender side and the treasury.

## Overview

A YieldLoan lender can name any stake credential as `lender_stake`, including a
script. The reward router is that script. It is a Plutus V3 stake validator
that holds a reward account and lets **anyone** withdraw the rewards, as long
as all of them, minus a small keeper tip, go to one fixed address.

A lender points every loan at their router. The rewards then flow to one fixed
address without the lender signing anything: a wallet, a cold-storage address,
a multisig or a DAO treasury. The pool in [`ylpool.md`](ylpool.md) uses the same
idea for its own loans: its script is its own router.

The router never reads a price and never swaps. Turning ADA rewards into a
stablecoin happens at the destination, for example in the pool.

## Actors

| Actor  | Role                                                                     |
|--------|--------------------------------------------------------------------------|
| Owner  | Sets up the router, chooses the stake pool, can retire the router.      |
| Keeper | Anyone. Submits the withdrawal and keeps the tip.                        |

## Validator `reward_router`

One stake script with a `withdraw` handler and a `publish` handler. Each owner
applies the parameters once and reuses the same router for all their loans.

Parameters:
- `owner: Credential`: who may choose the stake pool and retire the router.
  Checked with ContractsLibrary `authorization.is_authorized`, so the owner can
  be a key or a script.
- `destination: Address`: where the rewards go. Fixed for the router's life.
- `max_tip_lovelace: Int`: cap on the keeper tip, for example 5 ADA.
- `tip_ppm: Int`: tip as parts per million of the withdrawal, for example
  5,000 (0.5%).

The router's credential is `Script(hash)`, and that is what a lender puts in
`LoanTerms.lender_stake`.

### Withdraw (anyone)

The handler runs when the transaction withdraws from the router's reward
account. Let `amount` be the lovelace withdrawn.

- `tip = min(amount * tip_ppm / 1_000_000, max_tip_lovelace)`, rounded down.
- An output to `destination` holds at least `amount - tip` lovelace and carries
  an inline datum equal to the router's script hash (the router tag).
- A withdrawal of zero lovelace is allowed only if the owner authorises the
  transaction. This stops strangers from running the script for free.

The tag means one output cannot satisfy two routers that share a destination:
each router looks for an output carrying its own hash.

### Publish

| Certificate                        | Rule                                       |
|------------------------------------|--------------------------------------------|
| Register the stake credential      | Anyone, once. The deposit comes from them. |
| Delegate the vote to Always Abstain| Anyone.                                    |
| Delegate the vote to any other DRep| Rejected.                                  |
| Delegate to a stake pool           | The owner authorises.                      |
| Unregister                         | The owner authorises.                      |

Always Abstain keeps borrowers' locked ADA from voting for anyone. It also
satisfies the Plomin rule, which may require a DRep delegation before rewards
can be withdrawn. Whether script credentials are exempt is not yet tested.

## Transactions

### 1. Set up (owner)

Apply the parameters, register the credential, delegate to a stake pool and to
Always Abstain. One transaction.

### 2. Lend through the router (owner)

Create offers in YieldLoan with `lender_stake = Script(router_hash)`. Nothing
else changes in the P2P flow.

### 3. Harvest (keeper)

Withdraw the full reward balance, pay `amount - tip` to `destination` with the
router tag, keep the tip. Worth doing when the balance is large. A
reasonable rule is at least 200 ADA pending or every 5 epochs.

## Invariants

1. Rewards can only leave the reward account to `destination`, apart from a
   tip of at most `max_tip_lovelace`.
2. Only the owner can change the stake pool or retire the router.
3. The router's vote is never delegated to anyone but Always Abstain.
4. One output cannot pay two routers' withdrawals.

## Known limits

- The swap from ADA to a stablecoin cannot happen in the same transaction:
  Cardano DEX swaps are separate orders filled later.
- Each harvest costs a transaction fee and the tip. For a small lender, fees can
  take about 15% of a monthly harvest, so harvests should be infrequent.
- A new router earns nothing for about two epochs, the usual reward lag.
- **Compounding a P2P lender's rewards into the pool is v2.** The pool counts
  ADA at zero, so it cannot mint shares for ADA without a price. The v2 path is
  a zap order: the router pays a zap-order address whose datum names the
  lender, and a batcher swaps the ADA for USDCx on a DEX and deposits it in the
  pool for the lender's shares.
- The destination cannot change. To change it, the owner retires the router and
  uses a new one for new loans; open loans keep paying the old one.
