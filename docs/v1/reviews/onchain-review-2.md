# External on-chain review of v1 (pasted by the owner, 12 Dec 2026)

Reviewed: the five v1 validators at 124f6d5 (on-chain unchanged since 0973c44). 10 probe tests in audit.ak (passing on unmodified code); 2 Settings probes not in the file. No devnet runs; backend/frontend only secret-scanned (clean).

## 1. Critical: unrepayable offers
- Create sets no minimum on the ADA an offer holds (create.ak); Repay must leave exactly that amount (position.is_output, lovelace ==).
- The Ended output after a repay sits at the staked address, 22 bytes larger than the Offer. Fixture terms: ledger min 1,732,620 lovelace for Offer, 1,827,440 for Ended. An offer holding an amount in between can be created and taken, but the ledger rejects every Repay -> lender claims the collateral after grace.
- Wider: the lender can set both payout addresses while Active, raising the Ended minimum to 2,525,660.
- SDK sizes the reserve correctly for honest lenders (reserveFor) but buildTake never checks it; an attacker doesn't use the SDK.
- Fix: a reserve floor in Create, plus a check in buildTake and the offer list. A bare `lovelace >= 3_000_000` conjunct measured 12,303 bytes, 15 over the 12 KiB gate (scripts/check-blueprint.mjs).
- Confirm with a devnet negative test.

## 2. Medium: the admin can hurt running loans, instantly
- Apply delay hard-coded to 0 (off-chain/src/deploy/deploy.ts:442) while the README says changes go through "the Settings delay".
- Settings admits treasury_share_bps up to 100%; the stake script reads it at withdrawal time -> admin can take all yield of running loans.
- The library's Close burns the Settings NFT; afterwards any non-zero reward withdrawal fails, and closing a position needs a zero reward balance -> lender funds stuck forever. The library's docs warn against this.
- The price updater signs with the same admin credential (defaults to the deployer key) -> the backend's key holds all of the above.
- Fixes: cap the share in is_protocol_settings; reject Close and Burn in validators/settings.ak; deploy the price record with its own admin; set a real delay on testnets or correct the README.

## 3. Low
- Settings admits notice_ms = 0 with grace_ms = 0 -> on a Renewable loan the lender can give notice and claim in the next slot. Require notice_ms >= 60_000.
- When rewards_to is set, anyone can withdraw and attach foreign tokens to the payee's output (stake/position.ak, paid_to). Loan payouts already block this.
- Anyone can pre-register a position's stake credential with a legacy certificate (no witness needed) so that Create fails; costs the attacker 2 ADA each time. From ledger rules, not tested.

## 4. Design notes
- A lender delegating to a pool with 100% margin collects rewards as operator; the 10% share is 10% of nothing.
- The SDK pays the treasury at least 1 ADA per withdrawal, so small reward balances mostly go to the treasury.
- price/check.ak is unused (dead code).

## What held up
One position per transaction and exact mint checks on all six actions; no stake deregistration while Active; only the current borrower moves the vote; tagged payouts cannot be double counted; the SEC-01 fix closes repayment griefing through SetPayouts.
