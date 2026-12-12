# YieldLoan protocol

## Overview

YieldLoan is a peer to peer loan where the lender's interest is the staking
rewards of the borrower's collateral.

A **lender** offers a native token (the principal) on fixed terms. A
**borrower** accepts the offer by locking ADA at an address whose payment part
is the YieldLoan script and whose staking part is the lender's stake key. While
the loan is open the ledger pays the collateral's staking rewards to the
lender. The borrower repays inside a fixed window and gets the collateral back,
or the lender claims the collateral after the deadline.

The validator never reads a price. There is no oracle and no liquidation:
every offer and every loan is its own UTxO.

## Layers and build order

YieldLoan is built in layers. Each layer is a lender to the one below it, so
the P2P validator stays the only place where loans live.

| Step | Layer                         | Spec                                   | Status                         |
|------|-------------------------------|----------------------------------------|--------------------------------|
| 1    | Stake credential change       | this document, `LoanTerms`             | Done (types.ak)                |
| 2    | P2P core (this document)      | this document                          | Done (handlers and tests)      |
| 3    | Reward router                 | [`reward-router.md`](reward-router.md) | Draft                          |
| 4    | Minimal USDCx pool (`ylpool`) | [`ylpool.md`](ylpool.md)               | Draft, only if 1 to 3 are done |

Step 1 must land before the handlers are written, because Accept and Cancel
check the lender's stake credential. Step 4 starts only when steps 1 to 3 pass
their tests on preprod.

The lender's stake credential can be a script (step 1), so the collateral's
staking rewards can go to a contract instead of a person:

- a **reward router** forwards a lender's rewards to a fixed address, for
  example the lender's wallet or the pool (step 3);
- the **pool** is a script lender. It posts ordinary offers into this
  validator, and the rewards of every pool-funded loan accrue to the pool's
  own stake credential (step 4).

## Actors

| Actor    | Role                                                                          |
|----------|-------------------------------------------------------------------------------|
| Lender   | Creates and cancels offers, receives the repayment or the collateral.         |
| Borrower | Accepts an offer, locks the collateral, repays the loan.                      |
| Protocol | Maintains the Settings UTxO and receives the fee paid when a loan opens.      |

Repay and claim default need no signature. Anyone can submit them, and the
payouts go to the addresses fixed in the datum.

## Assets

- **Position NFT**: one token per position, under the YieldLoan policy.
  - The mint and spend handlers are one script, so the policy id equals the
    script hash.
  - The asset name is `blake2b_256` of the serialised seed output reference.
    The seed must be spent by the minting transaction, which makes the name
    unique.
  - The NFT is minted when an offer is created and burned when the position
    closes. It never sits anywhere but at the YieldLoan payment credential.
- **Principal**: the native token being lent. Settings names the one token that
  can be lent.
- **Collateral**: lovelace locked by the borrower.
- **Settings NFT**: identifies the Settings UTxO, which is managed with the
  ContractsLibrary Settings contract.

## Validator `yieldloan`

One script with a mint handler and a spend handler.

Parameters:
- `settings_policy: PolicyId`: policy id of the Settings NFT.
- `settings_token_name: AssetName`: asset name of the Settings NFT.

Types live in `on-chain/lib/yieldloan/types.ak`.

### Datum

A position UTxO carries an inline `PositionDatum`, which is `Offer`
(constructor 0) or `Active` (constructor 1). Both hold the same `LoanTerms`.

`LoanTerms`:

| Field                 | Meaning                                                            |
|-----------------------|--------------------------------------------------------------------|
| `lender_address`      | Where the lender is paid.                                          |
| `lender_stake`        | Stake credential the collateral must carry: a key or a script.     |
| `principal_asset`     | Policy id and asset name of the principal.                         |
| `principal_amount`    | Units the borrower receives.                                       |
| `repay_amount`        | Units the lender is owed. At least `principal_amount`.             |
| `collateral_lovelace` | Lovelace the borrower must lock.                                   |
| `duration_ms`         | Loan term in milliseconds.                                         |

`Offer` adds:

| Field        | Meaning                                              |
|--------------|------------------------------------------------------|
| `expires_at` | Last moment the offer can be accepted, POSIX ms.     |

`Active` adds:

| Field              | Meaning                                                               |
|--------------------|-----------------------------------------------------------------------|
| `borrower_address` | Where the collateral returns.                                         |
| `reserve_lovelace` | Lovelace that came with the offer UTxO. It returns to the lender.     |
| `repay_from`       | Start of the repayment window, POSIX ms.                              |
| `default_from`     | Maturity plus grace, POSIX ms. From here the lender may claim.        |

### Redeemers

Spend, `SpendAction`: `CancelOffer` (0), `AcceptOffer { max_fee }` (1),
`Repay` (2), `ClaimDefault` (3).

Mint, `MintAction`: `MintPosition { seed }` (0), `BurnPosition` (1).

### Settings value

The `current` value of the Settings datum is a `ProtocolSettings`:

| Field                                  | Meaning                                              |
|----------------------------------------|------------------------------------------------------|
| `version`                              | Bumped on every change.                              |
| `principal_asset`                      | The only token that can be lent.                     |
| `min_principal`                        | Smallest principal.                                  |
| `min_duration_ms`, `max_duration_ms`   | Allowed loan term.                                   |
| `fee_fixed_ppm`, `fee_per_year_ppm`    | Fee parameters, see Fee.                             |
| `repay_window_ms`, `grace_ms`          | Copied into each loan when it opens.                 |
| `max_validity_ms`                      | Widest validity range an accept transaction may use. |
| `treasury_address`                     | Where the fee is paid.                               |
| `paused`                               | Stops new offers and new loans only.                 |

The Settings validator admits a value only inside these ranges, so every loan
has an ordered life (see Time) and the admin cannot set a value that traps or
overcharges the loans opened under it:

- `min_principal > 0`
- `60_000 <= repay_window_ms < min_duration_ms <= max_duration_ms`. Validity
  ranges are counted in whole slots, so a window must be long enough to hit.
- `grace_ms >= 0`
- both fee rates between `0` and `1_000_000` ppm
- `0 < max_validity_ms <= 10_800_000` (three hours)
- `treasury_address` is an address an output can be sent to
- `principal_asset` has a 28-byte policy id and a name of at most 32 bytes

Settings is read as a reference input and is authentic only when it holds the
Settings NFT. Clients find it by that NFT: every propose or apply moves it to
a new UTxO. Its inline datum is the ContractsLibrary `SettingsDatum`, and
`current` is the `ProtocolSettings` constructor itself, not wrapped. It is read
when an offer is created and when it is accepted. An active loan never reads
it.

## Time

All times are POSIX milliseconds. When an offer is accepted:

- `opened_at` is the upper bound of the transaction's validity range
- `maturity = opened_at + duration_ms`
- `repay_from = maturity - repay_window_ms`
- `default_from = maturity + grace_ms`

`repay_window_ms` and `grace_ms` are taken from Settings at that moment and
stored in the loan as `repay_from` and `default_from`. Accept requires
`opened_at < repay_from < default_from`: the loan opens before its repay
window, the window is not empty, and default comes after it. Settings can
change between offer and accept, so this is checked at accept, not only when
Settings is written.

## Fee

The protocol fee is paid once, by the borrower, in the principal asset, when
the loan opens. It is a fixed part plus a part that grows with the term:

```
fee = ceil( P * (fee_fixed_ppm * Y + fee_per_year_ppm * T) / (1_000_000 * Y) )
```

`P` is `principal_amount`, `T` is `duration_ms` and `Y` is `31_536_000_000`,
the milliseconds in 365 days. The arithmetic is integer and rounds up.

## Transactions

### 1. Create offer (lender)

Checked by the mint handler with `MintPosition { seed }`.

- The seed UTxO is spent and exactly one token is minted under the policy,
  named after the seed.
- Exactly one output sits at the YieldLoan payment credential. It holds the
  NFT, `principal_amount` of the principal asset, ADA, and nothing else, and
  no reference script. Its lovelace is the reserve.
- Its datum is an inline `Offer`. `repay_amount >= principal_amount`, the
  duration is inside the Settings bounds, the principal is at least
  `min_principal` and positive, the collateral is positive, and the principal
  asset is the one in Settings.
- `lender_address` is payable (28-byte hashes, no pointer) and its payment
  credential is not the YieldLoan script; `lender_stake` is a 28-byte hash.
  An address that cannot be paid would freeze repay and claim default.
- Settings is a reference input holding the Settings NFT, and it is not paused.

### 2. Cancel offer (lender)

Spend with `CancelOffer`.

- The payment credential of `lender_address` authorises the transaction
  (ContractsLibrary `authorization.is_authorized`), so a lender can be a key
  or a script.
- The offer is the only input at the YieldLoan payment credential, and the NFT
  is burned.

### 3. Accept offer (borrower)

Spend with `AcceptOffer { max_fee }`.

- Settings is a reference input holding the Settings NFT, and it is not paused.
- The validity range is finite, no wider than `max_validity_ms`, and ends at or
  before `expires_at`.
- The offer is the only input whose payment credential is the YieldLoan script.
- Exactly one output sits at the YieldLoan payment credential.
  - Its stake credential is `Inline(lender_stake)`. A script credential is
    allowed, so a reward router or the pool can receive the rewards.
  - Its value is the NFT plus exactly `collateral_lovelace + reserve_lovelace`
    lovelace, where the reserve is the lovelace in the offer input.
  - Its datum is an inline `Active` with the same `LoanTerms`, and
    `repay_from` and `default_from` as computed under Time, with
    `opened_at < repay_from < default_from`.
  - It carries no reference script.
  - `borrower_address` is payable and not the YieldLoan script.
- Nothing is minted or burned under the policy.
- The fee is at most `max_fee`. When it is above zero, an output to
  `treasury_address` holds at least the fee in the loan's principal asset.

The validator does not check where the principal goes. The borrower builds
this transaction and takes it.

### 4. Repay (anyone, normally the borrower)

Spend with `Repay`.

- The validity range starts at or after `repay_from` and ends before
  `default_from`.
- The loan is the only input at the YieldLoan payment credential, and the NFT
  is burned.
- An output to `lender_address` holds at least `repay_amount` of the principal
  asset and at least `reserve_lovelace` lovelace, no other token, and carries
  the position's payout tag (see Payout tag).
- A separate output to `borrower_address` holds at least `collateral_lovelace`
  lovelace and nothing but ADA. Separate means it does not carry the payout
  tag, so one output cannot count for both when the lender and the borrower
  share an address.

### 5. Claim default (anyone, normally the lender)

Spend with `ClaimDefault`.

- The validity range starts at or after `default_from`.
- The loan is the only input at the YieldLoan payment credential, and the NFT
  is burned.
- An output to `lender_address` holds at least
  `collateral_lovelace + reserve_lovelace` lovelace, no token other than the
  principal asset, and carries the position's payout tag.

Repay and claim default can be submitted by anyone, so a payout holds only
the assets named above. It cannot be used to push foreign tokens onto the
lender or the borrower.

### Payout tag

Every payout to `lender_address` carries an inline datum equal to the
position NFT's asset name. A script lender, such as the pool, uses the tag to
match each incoming payment to the loan it closes, and the tag makes it plain
which obligation an output pays. A key lender can ignore it.

### Burning

`BurnPosition` passes when the transaction only burns tokens of the policy.
The spend rules above decide when an NFT may leave a position: cancel, repay
and claim default each require that exactly their own NFT is burned and
nothing else is minted or burned under the policy.

A spend fails unless the UTxO holds exactly one token of the policy, so value
sent to the script without a position NFT can never be spent.

## Invariants

1. Every authentic position carries exactly one NFT of the policy, and the NFT
   never leaves the script except to be burned.
2. The lender cannot take the collateral before `default_from`.
3. The borrower cannot take the collateral without paying `repay_amount` to the
   lender in the same transaction.
4. The collateral amount and its stake credential cannot change while a loan is
   active.
5. Accepted terms cannot change, by anyone, including whoever controls
   Settings.
6. Every loan that opens pays the computed fee. A default pays the protocol
   nothing.
7. Pausing or changing Settings never blocks cancel, repay or claim default.
8. One payment cannot satisfy two obligations: a transaction spends at most
   one position, and every lender payout is tagged with that position's name.

## Known limits

- A borrower who misses the grace period loses the whole collateral, even when
  it is worth far more than the debt.
- The lender chooses the stake pool and can change it. Rewards depend on that
  pool.
- The collateral's governance weight follows the lender's stake credential for
  the term. Router and pool credentials delegate to the Always Abstain DRep, so
  borrowers' ADA does not vote for anyone while it is locked. Offers should
  show the lender's DRep so borrowers can choose.
- Since the Plomin hard fork a key stake credential must be delegated to a DRep
  before it can withdraw rewards. Whether a script credential is exempt is not
  yet checked on preprod; router and pool scripts delegate to Always Abstain
  either way.
- A loan cannot be repaid before `repay_from`. Early repayment is on the
  roadmap.
- Settings stay admin-trusted for the fee, the term bounds and the window
  lengths a new loan gets, inside the ranges the Settings validator admits.
  The admin is one key, and a change takes effect after the apply delay. A
  loan takes its repay window and grace from Settings when it is accepted, not
  when the offer was posted, so a borrower should check the two dates shown
  before signing. A borrower's bound on the fee is `max_fee`. The admin can
  also close Settings for good, which stops new offers and loans; open offers
  can still be cancelled and open loans repaid or claimed.
- `repay_amount` has no upper bound. A lender can post an offer that asks for
  more of the principal asset than exists, and whoever accepts it cannot
  repay. Clients must show the repay amount before a borrower signs.
- The borrower's payout carries no tag of its own. A transaction that also
  spends from another protocol which owes the same address ADA, and which
  does not tag its own payments, could count one output for both.
- The contract does not check `expires_at` when an offer is created. The SDK
  refuses an offer that expires less than a minute ahead; an offer created
  expired by another client can only be cancelled.
- Staking rewards arrive two to three epochs after the snapshot that earned
  them, so some arrive after the loan closes.
