# v1 screenshots

Every screen and state of `spec/v1.md` section 7, against the mocked API
(`src/lib/api/mocks/`, preprod-like clock fixed at 11 Dec 2026 12:00 UTC, the
Mock wallet with 4,120 ADA and 2,000 tUSDC). Each shot also passed an axe check
in Chromium, colour contrast included.

Regenerate: `just -f frontend/Justfile screenshots` (binds port 5321), or
against a running `dev-mock` on 5320: `SHOTS_URL=http://localhost:5320 npx playwright test`.

| File                                                          | Screen and state                                                                                                                              | Use case |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `borrow-first-visit.png`                                      | Borrow, no wallet: heading, term filter, offers, wallet card with Connect wallet                                                              | UC2      |
| `borrow.png`                                                  | Borrow with a wallet: offers table (amount, term, collateral, you lock, risk, Review), wallet card with Max borrow, own offers and shortfalls | UC2      |
| `borrow-filter-180.png`                                       | Borrow filtered to 180 d                                                                                                                      | UC2      |
| `borrow-price.png`                                            | ADA price history sheet (Binance daily close, protocol price note)                                                                            | UC2      |
| `borrow-review-tip.png`                                       | Take review with an (i) tooltip open                                                                                                          | UC2      |
| `borrow-review.png`                                           | Take review: You get, before → after tiles, summary rows, one sign button                                                                     | UC2      |
| `borrow-done.png`                                             | Take done: the confirm moment, "Loan open. Repay … between …", See loan, Add to calendar                                                      | UC2      |
| `lend.png`                                                    | Lend: editor (amount, term, collateral, at the end) and the live summary (You earn, risk, lock, term, share)                                  | UC1      |
| `lend-amount-error.png`                                       | Lend: amount over the wallet, the field error and "Not enough tUSDC"                                                                          | UC1      |
| `lend-risk-tip.png`                                           | Lend: the Risk (i) tooltip open                                                                                                               | UC1      |
| `lend-keep-lending-advanced.png`                              | Lend: Keep lending with its date and hint, Advanced (payouts only) open, a bad payout address                                                 | UC1, UC5 |
| `lend-review.png` / `lend-done.png`                           | Post an Auto-renew offer: review, then "Offer live. Waiting for a borrower."                                                                  | UC1, UC6 |
| `portfolio.png`                                               | Portfolio: totals, "Needs you" strip, Lending / Borrowing, status chips and sort, one card per token                                          | all      |
| `portfolio-no-wallet.png`                                     | Portfolio without a wallet                                                                                                                    |          |
| `position-offer-anyone.png`                                   | A waiting offer seen by a passer-by: Borrow from here                                                                                         | UC2      |
| `position-lender-waiting.png`                                 | Lender: offer waiting                                                                                                                         | UC1      |
| `position-lender-expired.png`                                 | Lender: offer expired, Close                                                                                                                  | UC8      |
| `position-lender-reposted.png`                                | Lender: Keep lending, repaid and reposted                                                                                                     | UC5      |
| `position-lender-running.png`                                 | Lender: Renewable running, renewal block, Give notice                                                                                         | UC6      |
| `position-lender-lent.png`                                    | Lender: active before the window, custom rewards address (withdraw under "Anyone can")                                                        | UC3      |
| `position-lender-grace.png`                                   | Lender: past due, claim disabled with the date                                                                                                | UC7      |
| `position-lender-claimable.png`                               | Lender: not repaid, Claim the ADA                                                                                                             | UC7      |
| `position-lender-proceeds.png`                                | Lender: repaid, tUSDC waits, Close                                                                                                            | UC8      |
| `position-lender-collateral.png`                              | Lender: defaulted, ADA waits, Close                                                                                                           | UC7, UC8 |
| `position-lender-paid-out.png`                                | Lender: repaid to a payout address, Close for the reserve                                                                                     | UC8      |
| `position-borrower-lent.png`                                  | Borrower: before the window, Repay disabled ("no early repayment")                                                                            | UC4      |
| `position-borrower-soon.png`                                  | Borrower: due soon                                                                                                                            | UC4      |
| `position-borrower-window.png`                                | Borrower: window open, Repay, timeline, gauge                                                                                                 | UC4      |
| `position-borrower-grace.png`                                 | Borrower: past due, still repayable                                                                                                           | UC4      |
| `position-borrower-claimable.png`                             | Borrower: repayment closed                                                                                                                    | UC7      |
| `position-borrower-running.png`                               | Borrower: Renewable running, Give notice                                                                                                      | UC6      |
| `position-borrower-noticed.png`                               | Borrower: notice given, due on a period end                                                                                                   | UC6      |
| `position-borrower-defaulted.png`                             | Borrower: an orphaned token after a default                                                                                                   | UC7      |
| `position-closed.png`                                         | Closed (cancelled offer)                                                                                                                      | UC8      |
| `position-not-found.png`                                      | Unknown position id                                                                                                                           |          |
| `position-form-payouts.png`                                   | Lender: the change payouts form                                                                                                               | UC3      |
| `position-form-transfer.png` / `position-transfer-review.png` | Transfer (Sell): permanent warning, custom payouts, marketplace roadmap                                                                       | UC9      |
| `repay-review.png` / `repay-signing.png`                      | Repay: review, then the wallet step                                                                                                           | UC4      |
| `how-it-works.png`                                            | The "?" sheet                                                                                                                                 |          |
| `mobile-*.png`                                                | Borrow, Portfolio and a Position at 390 px                                                                                                    |          |
