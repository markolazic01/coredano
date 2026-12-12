# v1 screenshots

Every screen and state of `spec/v1.md` section 7, against the mocked API
(`src/lib/api/mocks/`, preprod-like clock fixed at 11 Dec 2026 12:00 UTC, the
Mock wallet with 4,120 ADA and 2,000 tUSDC). Each shot also passed an axe check
in Chromium, colour contrast included.

Regenerate: `just -f frontend/Justfile screenshots` (binds port 5321), or
against a running `dev-mock` on 5320: `SHOTS_URL=http://localhost:5320 npx playwright test`.

| File                                                          | Screen and state                                                                               | Use case |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------- |
| `borrow-first-visit.png`                                      | Borrow, no wallet, first visit: promise, 3 steps, book with "Connect to check"                 | UC2      |
| `borrow.png`                                                  | Borrow with a wallet: Best for you, badges (term, end, ratio, risk), own offers, ADA shortfall | UC2      |
| `borrow-filter-renewable.png`                                 | Borrow filtered to Renewable, "N hidden by the filters"                                        | UC2, UC6 |
| `borrow-review.png`                                           | Take review: before → after, the one-line pre-sign promise                                     | UC2      |
| `borrow-review-drep.png`                                      | Take review with the optional DRep picker open                                                 | UC2      |
| `borrow-done.png`                                             | Take done: "Loan open. Repay … between …", See loan, Add to calendar                           | UC2      |
| `lend.png`                                                    | Lend: selectors, risk line, yield, quote, end-of-term choice, your offers                      | UC1      |
| `lend-keep-lending-advanced.png`                              | Lend: Keep lending until a date, Advanced open, a bad payout address                           | UC1, UC5 |
| `lend-review.png` / `lend-done.png`                           | Post a Renewable offer: review, then "Offer live. Waiting for a borrower."                     | UC1, UC6 |
| `portfolio.png`                                               | Portfolio: one card per token, both sides, five sections, notices                              | all      |
| `portfolio-no-wallet.png`                                     | Portfolio without a wallet                                                                     |          |
| `position-offer-anyone.png`                                   | A waiting offer seen by a passer-by: Borrow from here                                          | UC2      |
| `position-lender-waiting.png`                                 | Lender: offer waiting                                                                          | UC1      |
| `position-lender-expired.png`                                 | Lender: offer expired, Close                                                                   | UC8      |
| `position-lender-reposted.png`                                | Lender: Keep lending, repaid and reposted                                                      | UC5      |
| `position-lender-running.png`                                 | Lender: Renewable running, renewal block, Give notice                                          | UC6      |
| `position-lender-lent.png`                                    | Lender: active before the window, custom rewards address (withdraw under "Anyone can")         | UC3      |
| `position-lender-grace.png`                                   | Lender: past due, claim disabled with the date                                                 | UC7      |
| `position-lender-claimable.png`                               | Lender: not repaid, Claim the ADA                                                              | UC7      |
| `position-lender-proceeds.png`                                | Lender: repaid, tUSDC waits, Close                                                             | UC8      |
| `position-lender-collateral.png`                              | Lender: defaulted, ADA waits, Close                                                            | UC7, UC8 |
| `position-lender-paid-out.png`                                | Lender: repaid to a payout address, Close for the reserve                                      | UC8      |
| `position-borrower-lent.png`                                  | Borrower: before the window, Repay disabled ("no early repayment")                             | UC4      |
| `position-borrower-soon.png`                                  | Borrower: due soon                                                                             | UC4      |
| `position-borrower-window.png`                                | Borrower: window open, Repay, timeline, gauge                                                  | UC4      |
| `position-borrower-grace.png`                                 | Borrower: past due, still repayable                                                            | UC4      |
| `position-borrower-claimable.png`                             | Borrower: repayment closed                                                                     | UC7      |
| `position-borrower-running.png`                               | Borrower: Renewable running, Give notice                                                       | UC6      |
| `position-borrower-noticed.png`                               | Borrower: notice given, due on a period end                                                    | UC6      |
| `position-borrower-defaulted.png`                             | Borrower: an orphaned token after a default                                                    | UC7      |
| `position-closed.png`                                         | Closed (cancelled offer)                                                                       | UC8      |
| `position-not-found.png`                                      | Unknown position id                                                                            |          |
| `position-form-pool.png`                                      | Lender: change payouts and change pool forms                                                   | UC3      |
| `position-form-vote.png`                                      | Borrower: change vote                                                                          | UC2      |
| `position-form-transfer.png` / `position-transfer-review.png` | Transfer (Sell): permanent warning, custom payouts, marketplace roadmap                        | UC9      |
| `repay-review.png` / `repay-signing.png`                      | Repay: review, then the wallet step                                                            | UC4      |
| `how-it-works.png`                                            | The "?" sheet                                                                                  |          |
| `mobile-*.png`                                                | Borrow, Portfolio and a Position at 390 px                                                     |          |
