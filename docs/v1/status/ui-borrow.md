# Status: redesign screen A (Borrow, wallet card, ADA price sheet, take / pre-sign sheet)

Branch `v1/ui-borrow`, off `v1/integration` (`a2c41b5`). Frontend only; on-chain, SDK and backend unchanged.

## Done

- Borrow matches the frame "Borrow": head ("Borrow against your ADA" + one line), the term filter as the
  sliding `SegmentedControl` (All, 30 d, 90 d, 180 d), the offers card (Amount, Term, Collateral, You lock,
  `RiskMeter`, quiet "Review"), and the wallet card filling the column height (ADA, its worth at the
  protocol price, tUSDC, Max borrow with its (i), and the ADA price row with a 30-day sparkline).
- Rows that cannot be taken keep their reason (Need N more ADA (i), Your offer, Price updating, Loans
  paused...) and a quiet "Open" to the position page. Badges: Renewable / Keep lending (spec 7); Pay back
  is the plain case. The row under review is marked. On a phone each row is a card (frame "Mobile").
- `AdaPriceSheet` (new): `Sheet size="wide"` + `PriceChart` (1Y first), source "Binance daily close,
  ADA/USDT", note "Loans use the protocol price, X tUSDC". The app's price stays the protocol price.
- `TxSheet`: the take review has the "You get" figure, term and risk, before / after tiles, closed
  `LabelValues` summary, the warning line, one solid primary sign button and "You sign in your wallet.";
  endings and the done state use `Button` and `ConfirmMoment`. Every state, title and test id kept
  (titles stay "Borrow X tUSDC": the e2e SHEET names depend on them).
- `offerBook.maxBorrow` (+ property test): the most principal whose collateral fits after network costs.

## Removed by the design (owner-approved frame has none of these)

The promise block and 3 steps, the market stat line, the "I want" ask input, "Best for you", the
Collateral / Ends / Sort selects and the "Only offers I can take" switch, the Expires column. The
`offerBook` filter / sort logic stays (tested) for later use.

## Deviations

- Sheet title stays "Borrow X tUSDC" (frame: "Review loan"); the fee line is "You sign in your wallet."
  (no fee estimate before the build).
- The price row shows tUSDC (the protocol price), not "$"; the age sits on the label line so the row
  fits the card.
- `src/app/routes.test.tsx`: the old-route redirect test asserted the old Borrow heading; updated
  (one regex, outside the listed files).

## Interface requests

None.
