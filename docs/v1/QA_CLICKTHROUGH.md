# v1 click-through QA (product and UX)

Run: 2026-12-12, 18:30 to 18:40 UTC. `v1/integration` at `1afaa44`. Backend 5320, frontend 5321, `deployments/devnet-v1.json`, new wallets (`DEMO_WALLET_NAMESPACE=yieldloan-qa1`), the 17 seeded positions as one scenario per state. Playwright, headless, 1280×900.

The money paths were already clicked end to end by the fast e2e suite (`demo/e2e`, 21/21 green at `420ef1e`; only docs changed since). This run did not repeat them. It covered what that suite does not check: every state as each token holder, the pre-sign numbers against the chain, the console, axe, and three failure cases.

Screenshots of defects and key states: `docs/v1/qa/`.

## Checklist

| Path | Step | Result |
|---|---|---|
| Screens | Borrow, Lend, Portfolio (lender, borrower, buyer), not-found: axe, console | pass: 0 axe violations, 0 console errors |
| States | 17 seeded positions × each token holder (24 pages): heading, region, amounts and dates against the API, position value against the chain UTxO, axe, console | pass: values match the chain, 0 axe violations, 0 console errors. One rewards figure is off (QA-4). |
| UC1 | Post Pay me back, 9,000 tUSDC, 400%, 180 d (UC1 lender): risk line, pre-sign, done, chain | pass: "Balanced, covered unless ADA falls more than 75%", lock about 80,000 ADA at 0.45, chain value 9,000 tUSDC + 3 ADA, ratio 40000, 180 d. Keep lending and Renewable are covered by e2e `uc1-offer`. |
| UC1 fail | Insufficient funds: UC1 buyer (40,020 ADA) on that 80,000 ADA offer | pass: the row shows "Need 39,982 more ADA" with a tip and no Borrow button (`qa/need-more-ada.png`) |
| UC2 fail | Rejected signature: Take with the wallet declining | pass: "You declined in your wallet. Nothing was sent. Try again"; the position stays an offer (`qa/signature-declined.png`) |
| UC2 | Take offer-pay-back (Borrower): pre-sign, then sign | pass: lock 667 ADA = chain 666.67; wallet delta right. Done copy is off (QA-2). The vote line is false (QA-1). |
| UC2 reload | Reload 2.5 s after sign, while "Confirming" | pass: the tracked tx survives (sessionStorage), the toast arrives, the Portfolio card shows the right window. The toast times are off (QA-2). |
| UC3 | Change vote to Abstain (Borrower) | pass: chain drep `abstain` |
| UC3 / UC9 | Withdraw rewards as the Buyer, who bought the lender token of loan-sold | pass: 31.18 ADA, 3.12 to the treasury, 28.06 to the buyer; matches the pre-sign |
| UC4 / UC5 | Repay, Pay me back and Keep lending | not re-run (repay windows were 20+ minutes away). Covered by e2e `uc4-repay`, `uc5-keep-lending` (green). The pre-sign reads principal and collateral from the chain view (`frontend/src/lib/tx/summary.ts:252`). |
| UC6 | Give notice on loan-renewing (Borrower B) | pass on chain: running → before-window, due 18:56:55 = the shown next renewal. The pre-sign has no due date (QA-3). |
| UC7 | Claim loan-claimable (Lender A) | pass: pre-sign "Claim 1,133 ADA" = chain collateral; ended, defaulted, holds collateral. The borrower page says "You keep the tUSDC; the 1,133 ADA go to the lender." |
| UC8 | Close ended-repaid (Lender C); cancel the 9,000 tUSDC offer (UC1 lender) | pass: the 13.31 ADA withdrawal on the pre-sign matches the chain; closed. The cancel returns 9,000 tUSDC + 3 ADA. |
| UC9 | Custom-payout and permanent-transfer warnings | present in the copy (`Position.tsx:852-858`, `Portfolio.tsx:251`); clicked by e2e `uc9-transfer` |
| Copy | "published by the protocol", "miss the date and the ADA goes to the lender", "no interest · no liquidation", marketplace on the roadmap | present on Borrow, Lend, the Take pre-sign, the collateral gauge, Transfer |
| Console | Every tx flow | one console error per tx: `404 /api/chain/txs/<hash>` while it confirms (QA-5) |

## Findings

- **QA-1 (Major)**: The Take pre-sign says "Your vote: Abstain" and the picker calls Abstain the default (spec 7). When the borrower does not pick, `drep: null` is sent, so no vote certificate is made. On chain the vote is null, and the position page then says "not set (counts as no vote)". Code: `Borrow.tsx:258`, `summary.ts:93`, `format.ts:151`. Seeded loans show the same (`qa/vote-not-set-borrower.png`).
- **QA-2 (Major)**: Take's done text and toast give the repay window from the moment the sheet opened (`windowAtTake(ctx.now)`, `summary.ts:197,214`), not the chain's `opened_at`. Shown: 19:02:13 to 19:04:13. Chain: 19:02:32 to 19:04:32 (`qa/take-done-toast-times.png`).
- **QA-3 (Major)**: The Give notice pre-sign and done text never state the resulting due date ("at least 2 days from now", "The due date is set."). Code: `summary.ts:314-334`.
- **QA-4 (Major)**: "Rewards so far" (indexed `earnedLovelace`) is below "Ready to withdraw" (the account's `withdrawable`) while Withdrawn is 0. Example on loan-claimable: 11.78 vs 17.65 ADA. Code: `Position.tsx:228-233`, `backend/src/views.ts:156-157` (`qa/rewards-so-far-below-withdrawable.png`).
- **QA-5 (Minor)**: Polling for tx confirmation uses a 404 as "not yet" (`lib/api/client.ts:142`), so every transaction logs console errors.
- **QA-6 (Minor, test tooling)**: `demo/e2e/ui.ts:142` `connect()` matches wallet buttons by substring, so the demo people "Borrower" and "Lender A" cannot be used (strict-mode clash with "UC1 borrower" and others).
