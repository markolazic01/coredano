# Stream 1e: Frontend (v1)

Branch `v1/frontend`, cut from `v1/integration` at 7e9031a. Owner: `frontend/` only. Not merged into `v1/integration`; the coordinator merges.

## Done

spec/v1.md section 7 is built in the existing design language (`tokens.css` plus the existing classes; new classes in `styles.css` use only tokens), against the mocked API of INTERFACES.md section 4.

| Area | What | Files |
|---|---|---|
| API | v1 zod schemas for every REST shape: PositionView, OfferRow with quote, PortfolioItem, PriceView, StakeDetail, config with deployment, settings, presets, risk, dayMs. Amounts are bigint, times are ms. Client for every endpoint; portfolio takes at most 20 addresses. | `src/lib/api/schemas.ts`, `client.ts` |
| Mock API | One position per state of spec 4.1 (24 seeds, by key), preprod-like clock, risk table imported from `docs/v1/backtest/risk.json`. After a submit, the new position and the event exist, so every flow runs end to end in `dev-mock`. | `src/lib/api/mocks/` |
| State logic | Phase from the clock (so countdowns flip buttons without a refetch). Buttons per side and per phase, each disabled one with its reason. Status words for every state and side, the six notices, the timeline, renewal dates (SM-N03). | `src/lib/position.ts` |
| Lend | Amount; term 30/90/180; collateral 250/300/400; the risk line from the back-test with the estimated yield; Pay me back / Keep lending until [date] / Renew with the same borrower. Advanced: stake pool, send rewards to, send repayments to. "Your offers" list. | `src/screens/Lend.tsx`, `src/lib/lendForm.ts` |
| Borrow | Offer book of waiting offers with badges (term, end of term, ratio, risk). Filters, sort and "only offers I can take". Best for you. The pre-sign sentence from spec 7, word for word. Optional DRep picker, default Abstain; an invalid id blocks signing. | `src/screens/Borrow.tsx`, `src/lib/offerBook.ts`, `src/components/DRepPicker.tsx`, `src/components/TxSheet.tsx` |
| Portfolio | One card per token held, both sides. Sections: Needs action, Borrowing, Lending, Offers waiting for a borrower, Settled. Each card has a status pill, headline, countdown, rewards so far and notices, plus a custom-payout warning on lender cards. | `src/screens/Portfolio.tsx`, `src/lib/portfolio.ts` |
| Position | Header with badges, status, countdown and notices. Timeline (window and grace) or the renewal block. Collateral gauge at the published price, informational. Lender side: rewards, withdraw, change pool, change payouts, give notice, claim, close. Borrower side: repay only inside the window, give notice, change vote. "Anyone can" holds take and the custom-payout claim and withdraw. The orphaned old-borrower token gets a note. A 404 page. | `src/screens/Position.tsx` |
| Transfer (Sell) | Send a side's token to an address. Warns that it is permanent and that custom payouts stay; says a marketplace is roadmap. | `Position.tsx` TransferForm |
| Transactions | Builders for all 11 v1 actions, each returning `BuiltTx`. Adapter to the SDK's `build*` (INTERFACES 3.4). The tracked deadline is the validity end. YieldLoanError codes become plain sentences. | `src/lib/tx/`, `src/lib/errors.ts`, `src/app/tx.tsx` |
| Banners | Paused ("New loans are paused. Existing loans are not affected.") and stale price. | `src/app/Banners.tsx` |
| Accessibility | axe on every screen and every fixture state in jsdom (no colour contrast). The screenshot run repeats axe in Chromium with colour contrast. Fixed: name/label mismatches, heading order, the stepper's live region, and labels on the radio cards. | `src/a11y.test.tsx`, `e2e/screens.spec.ts` |
| Screenshots | 43 PNGs, every screen and state, desktop and mobile, with an index | `frontend/docs/screenshots/v1/` (`README.md`), `just screenshots` |

### How each flow runs in the app

```mermaid
stateDiagram-v2
  direction LR
  [*] --> waiting: Lend · Post offer (UC1)
  waiting --> expired: clock ≥ expiresAt
  waiting --> closedS: lender Close (UC8)
  expired --> closedS: lender Close
  waiting --> beforeWindow: Borrow · take (UC2)
  waiting --> running: take a Renewable (UC6)
  running --> beforeWindow: Give notice, either side
  beforeWindow --> repayWindow: clock ≥ due − 7d
  repayWindow --> grace: clock ≥ due
  grace --> claimable: clock ≥ due + 3d
  repayWindow --> ended: Repay (UC4)
  grace --> ended: Repay
  repayWindow --> waiting: Repay, Keep lending before until (UC5)
  claimable --> ended: Claim (UC7)
  ended --> closedS: lender Close (UC8)
  closedS: closed
  beforeWindow: before-window
  repayWindow: repay-window
```

The buttons each side sees come from `lenderActions`, `borrowerActions` and `anyoneActions` in `src/lib/position.ts`. `src/lib/position.test.ts` pins the full table, every fixture state × side. In short:

| Phase | Lender side | Borrower side | Anyone |
|---|---|---|---|
| waiting | Close offer, pool, payouts, transfer; withdraw if rewards | — | Borrow (not your own, not within 60 s of expiry) |
| expired | Close offer, pool, payouts, transfer | — | — |
| running (Renewable) | Give notice, withdraw, pool, payouts, transfer | Give notice, vote, transfer; Repay off ("no due date until notice") | — |
| before-window | Claim off ("You can claim on …"), pool, payouts, transfer | Repay off ("Repayment opens on … There is no early repayment."), vote, transfer; notice off once given | withdraw when rewards_to is set |
| repay-window, grace | Claim off, pool, payouts, transfer | **Repay** (off within 60 s of claimFrom), vote, transfer | same |
| claimable | **Claim the ADA**, withdraw, pool, payouts, transfer | Repay off ("Repayment closed; the lender may claim."), vote, transfer | Claim when proceeds_to is set |
| ended | **Close** (collects proceeds or collateral, last rewards, deposit), payouts, transfer | orphaned token: a note, no buttons | — |
| closed | — | — | — |

Withdraw shows on the lender side only when rewards go to the token holder. With a custom `rewards_to`, it appears under "Anyone can" for everybody, the lender included (a bug found and fixed here, with a regression test).

## Tests

- 516 tests in 30 files, all passing. Coverage: 98.62% statements, 93.95% branches, 99.16% lines.
- Rule ids are in the test names: UC1–UC9, SM-*, NP-09, EC-13, TX-*.
- Each rule has a passing case and a refused case. Examples: the repay window bounds and the 60 s margin; claim before and after grace; notice once (NP-09); taking your own offer; an offer about to expire; payout addresses (SM-C03); a stale price; paused (EC-13); an invalid DRep id.
- fast-check properties (seed 42):
  - collateral: exact ceiling, monotone in ratio and price;
  - phase order in time;
  - `noticeDue` lands on a period end, within one term of `upper + notice`;
  - the exact ADA shortfall;
  - fillable offers rank first.
- `src/a11y.test.tsx`: 33 axe runs, including a harness test that a missing button name is caught.
- `e2e/screens.spec.ts`: 35 Playwright runs. Each takes a screenshot and runs axe in Chromium.

## `just check` (frontend), tail

```
 Test Files  30 passed (30)
      Tests  516 passed (516)
Statements   : 98.62% ( 1215/1232 )
Branches     : 93.95% ( 1073/1142 )
Functions    : 98.01% ( 297/303 )
Lines        : 99.16% ( 1065/1074 )
npm audit --omit=dev --audit-level=high
found 0 vulnerabilities
just bundle-check
VITE_NETWORK=preprod VITE_API_MOCKS=false npx vite build --logLevel warn
(!) Some chunks are larger than 500 kB after minification. (same warning as the baseline)
✓ preprod bundle has no demo wallets
EXIT 0
```

## Deviations and decisions (please check)

1. **Buttons from the clock, not from `PositionView.actions`.** The app recomputes the phase and the actions locally, mirroring `availableActions`, so a countdown that reaches the window enables Repay without a refetch. The backend's `actions` field is parsed but not used to decide buttons. If the two ever disagree, the chain decides and the error copy explains.
2. **`min_collateral_lovelace` is fixed at 5 ADA** in the Lend form (`MIN_COLLATERAL_LOVELACE`). Spec 3 has it as a term, but section 7 has no field for it.
3. **Offer expiry:** 30 network days for Pay back and Renewable; for Keep lending, the `until` date. Spec 7 names no expiry field.
4. **"Offer still waiting"** uses the latest `created`/`reposted` event, or `updatedAt` when no events are loaded (the Portfolio card). The rule is "older than one network day".
5. **Mock config is preprod-like** (1 day = 1 day). The devnet path (1 day = 1 minute, times shown to the second, Keep lending as a day count) is covered by tests with `dayMs: 60_000`.
6. **The SDK is typed locally** as `SdkV1` (INTERFACES 3.3–3.4) and the module is cast to it, until stream 1c's v1 SDK lands. `loadSdk` is the only untested line (`v8 ignore`, browser only).
7. **Untakeable rows in the book** link to the position page ("Open"). The page says why the offer can't be taken and what else is possible.
8. **"Who publishes the price" copy** follows spec 4.3: at least two public sources, refreshed about every 5 minutes.

## Interface requests

1. **`chainFetcher(url)` in the SDK (INTERFACES 3).** The app builds without a Blockfrost key. It passes the SDK a keyless, Blockfrost-compatible fetcher for the backend's `/api/chain` (stage 1 had `chainFetcher`). Please export `chainFetcher(baseUrl): IFetcher` from `coredano-off-chain`, or say which fetcher the `ctx` should carry. Until then, the adapter calls `sdk.chainFetcher`.
2. **`BuiltTx.positionId` on `buildTransfer`.** INTERFACES 3.4 says every builder returns `positionId`. A transfer takes only `unit` and `to`. The adapter keeps the app's own id when the SDK returns an empty one. Please confirm that `buildTransfer` returns the position's id; that is needed to track confirmation.

## Not done / blocked

- Not run against the live devnet: the v1 SDK and backend are not on `v1/integration` yet. Everything runs against the mocked API, and `dev-mock` exercises every flow end to end.
- The root `just check` was not run here (it covers other streams); the frontend gate is green.

- **Fix round (12 Dec, integration):** owner UI decisions applied (no pool picker, no voting, three compact end-of-term choices with one hint line, no Earn). The app's Take passes `drep: null`. Uses the additive backend route `GET /api/chain/tx-status/:hash` (QA-5). The builder adapter keeps `changePool` / `changeVote` / `drep` so the SDK surface is unchanged.

## Redesign foundation (12 Dec, approved redesign)

Done on `v1/integration`: tokens (light + dark, AA pairs tested), Inter Tight, `design.css` (shell + shared components), the app shell (inlined brand logo, sliding nav pill, pages slide in from their side, phone bottom tab bar), shared components in `src/components/` (Card, LabelValue(s), InfoTooltip, Button by importance, SegmentedControl, Status/Filter chips, RiskMeter, AmountInput, Sheet, CountUp, Ribbon, ConfirmMoment, Sparkline, PriceChart), the ADA history asset `public/data/ada-daily.json` with `deps.adaHistory` / `useAdaHistory`. Screens are not restyled yet. Frame map and per-agent file ownership: `docs/v1/design/README.md`.

`just check` (frontend), tail: prettier, eslint, tsc clean; vitest 39 files, 697 tests; coverage lines 99.09%; npm audit 0; bundle-check "preprod bundle has no demo wallets".

Interface requests: none (no API, SDK or backend change). The ADA history is a static frontend asset, context only; the current price stays the protocol price from the API.

## Redesign B: Lend (13 Dec, branch `v1/ui-lend`)

Done: Lend and its amount error state to the approved frames. Editor card: `AmountInput` (separators, at most 6 decimals, min from `settings.minPrincipal`, max = wallet balance with the Max chip, one-line error with shake, hint "Wallet 2,000 tUSDC · min 1"), `SegmentedControl` for term, collateral and the end of the term (one hint line), "Advanced · payouts" as two choices (whoever holds the lender token, or a fixed address with its input; the old typed-address check is unchanged). Summary card (`Card raised`, region "Your offer"): drawn ribbon, "You earn ~6.3% /yr" easing to new values (220ms, off under reduced motion), `LabelValues` (Risk with `RiskMeter`, Borrower locks, Term, Your share, each with an (i)), one helper line (what the collateral covers, or paused / loading), one primary button whose disabled label is the reason (`postBlockedLabel` in `lib/lendForm.ts`: "Not enough tUSDC", "Enter at least 1 tUSDC", "Pick a date", "Pick a later date", "Check the payout address", "New loans are paused"). Your offers: porcelain rows with a status chip. Data paths, the Create call and its terms are unchanged. CSS in `src/screens/Lend.css`; Lend-only legacy rules removed from the `/* Lend */` section of `styles.css`.

Tests: `Lend.test.tsx` 18 (was 14), `lendForm.test.ts` +3 (`postBlockedLabel`), a11y Lend case now opens a fixed payout address with an error. E2E selectors changed: `demo/e2e/ui.ts` (`fillLend` picks "A fixed address" before typing, `postButton`, `ERRORS.notEnough` / `belowMin` are the amount field's lines), `demo/e2e/uc1-offer.spec.ts` (refusals read the button's reason and the field's alert), `frontend/e2e/screens.spec.ts` (Advanced · payouts, new "lend, amount error" shot).

`just check` (frontend), tail: prettier, eslint, tsc clean; vitest 39 files, 704 tests; coverage lines 99.1%; npm audit 0; "preprod bundle has no demo wallets". `demo` check green.

Deviations: the summary ribbon draws in but has no light loop (the frame has one; the approved rule keeps the loop for where rewards accrue). Risk and Borrower locks keep their (i) (the back-test numbers and the price behind the lock; e2e reads them). The posted state stays in the shared review sheet (TxSheet), not in the summary card as in the frame. The button says "Post offer" (no amount), as in the frame.

Interface requests (foundation, not edited):
1. `CountUp` times its frames from `performance.now()` but steps on the frame timestamp; where the two clocks differ (jsdom) the progress leaves 0..1 and the value overshoots wildly. Clamp the progress and take `t0` from the first frame (done locally in Lend's `useTween`).
2. `CountUp` renders the value twice (aria-hidden + sr-only), so `textContent`-based checks of a row see it twice; Lend uses a local tween for that reason.
3. Disabled `yl-btn--primary` is grey; the frame shows a pale ultramarine fill. Keep if intentional.
4. Dead legacy rules outside the Lend section (`.big-yield`, `.end-choice .custom-term`, `.advanced[open]`, `.offer-line-facts`, mobile `.lend-grid` / `.form-card` / `.readout`) can go in the final cleanup.

## Redesign C: Portfolio and Position (13 Dec)

Done (branch `v1/ui-portfolio`): Portfolio (totals, "Needs you" strip with one solid action
per row, Lending / Borrowing with counts hidden when one side only, status chips All / Active /
Offers / Ended with counts, sort Most urgent / Newest / Largest, porcelain cards with the role
token, one figure, two rows, the flowing ribbon only on accruing lender loans) and Position in
every state (head with role token, chip, title, next date; lender rewards card with the ribbon;
borrower repay card with the solid Repay; four-step timeline with today; collateral gauge;
details; actions card with disabled reasons; terms and history). Transfer and Change payouts open
in a sheet (frame Transfer); the forms keep their names, so `demo/e2e/ui.ts` still finds them
inside the side's region. Pure logic in `lib/portfolio.ts` (`faceOf`, `groupOf`, `needsYou`,
`sortCards`, `totalsOf`) and `lib/position.ts` (`chipOf`, `refOf`, `stepsOf`), all tested.
Legacy Portfolio / position rules removed from `styles.css` (only these screens used them).

Deviations: the status headline stays under the title (it is the page's live status); the
collateral gauge and "Terms and history" stay (spec 7 data paths, not in the frames); notices
the chip already says are not repeated. The region "Your lender side" / "Your borrower side" now
wraps the side's whole page body (hero card, timeline, details, actions), because the frames put
the side's buttons in two cards (Withdraw / Repay in the hero, the rest in the aside).

Interface requests:
- To A (TxSheet): the repay / claim / close / notice sheets are rendered by `TxSheet`; C did
  not edit it. Copy C would like there, if A agrees: Claim's sign button in ink (the frame's
  "Claim the ADA solid ink"), Repay's in primary.
- Shared: `RoleToken` (`screens/Portfolio.tsx`, CSS `.yl-tok` in `Portfolio.css`) is used by
  Portfolio and Position; worth moving to `components/` with the foundation.

`just check` (frontend): green; vitest 717 passed; coverage statements 98.42%, branches 92.64%.

- **Test funds (13 Dec, `v1/faucet`):** `useFaucet` (`src/app/useFaucet.ts`, logic in `src/lib/faucet.ts`) and `FaucetChip` / `FaucetSheet` / `FaucetMenuItem` / `FaucetNudge` (`src/components/Faucet.tsx`, `faucet-*` classes, tokens only) replace the stage 1 `FaucetButton`. Header chip (wallet menu on phones); nudges on Lend (over balance) and Borrow (no affordable offer). `just check` green: 552 tests.
- **Theme and test-funds styling (13 Dec, on master):** light by default for everyone, ignoring the OS setting (owner decision). `tokens.css` dark is `:root[data-theme="dark"]` only, with no `prefers-color-scheme` rule. A sun/moon toggle sits in the header (in the wallet menu on phones). It is saved in localStorage `yl-theme` (`src/lib/theme.ts`) and applied before first paint by the inline script in `index.html`. Test funds follow the approved frame: a drop-icon chip with an open state, a popover under the header with the network pill, tiles, "N per request", states (sending spinner, Sent ✓ · View tx ↗, cooling and error with Retry, all with the button disabled in place), "Copy address & open faucet ↗" on preview/preprod, and soft-pill nudges. Motion is off under reduced motion. Tests: `lib/theme.test.ts`, `Faucet.test.tsx` (popover Esc/outside/toggle, sending), `styles.test.ts`. Deviation: the preview/preprod "Get test ADA ↗" nudge still opens the official faucet directly; the frame has it open the sheet.

## Redesign integration (13 Dec, branch `v1/integration`)

Merged `v1/ui-borrow` (A), `v1/ui-lend` (B) and `v1/ui-portfolio` (C). The only conflict was this
file (both sections kept). Fixes found by the fast e2e run on the devnet (5310/5311) and the visual
pass (light, dark, 390px):

- Portfolio: the "Needs you" rows carry `data-needs-id`, not `data-position-id`, so one id finds one
  card (IR-2; e2e `card()` hit two elements). Test in `Portfolio.test.tsx`.
- The status chip of an offer uses the pill's words, "Waiting for a borrower" and "Repaid and
  reposted" (UC1, UC5; was "Offer" / "Reposted"). "Still waiting" stays. Test in `position.test.ts`.
- Transfer sheet: the custom-payout warning line stays visible; its (i) no longer repeats the
  phrase, so e2e UC9 finds the visible line, not the hidden tooltip.
- Mobile Borrow: a row you can't take shows its reason on one line with Open filling the rest (it
  wrapped to three lines). Mobile Lend: the three end-of-term choices no longer touch.
- e2e (`demo/e2e/ui.ts`): the wallet chip's name is "Wallet <label>: <balances>", so `connect()`
  matches `^Wallet <label>` followed by ":" , "," or the end (still exact per QA-6).

Screenshots re-shot (46, axe in Chromium); `borrow-filter-renewable.png` removed (the filter is
gone), README updated.

Interface requests: none new. Open from A/B/C: `CountUp` clamp and double text, the disabled
primary fill, dead legacy rules in `styles.css`, `RoleToken` to `components/`, Claim's sign button
in ink in TxSheet.

## 13 Dec · Landing page checkpoint (UC1, UC2, UC3, UC7, UC9)

Imported the landing page, calculator, position cards, film and captions from
`54fcd35`. The app bundle is built separately from frontend source. The root
gate now includes the landing tests. `just -f landing/Justfile check` ended with
`pass 14`, `fail 0`. No new interface requests.

## 13 Dec · Hosted app handoff (UC1, UC2, UC3, UC9)

Hosted builds serve the landing page at `/` and the current app at `/app/`.
Old app links redirect with their query strings intact. Calculator terms can
prefill an editable offer. The app still handles pricing, wallet connection,
review and submission. Verified both directions of navigation and the two
token cards in the combined local build. The Preview build resolves its
assets with mocks disabled. No new interface requests.

Root `just check` passed (784 frontend tests and 17 landing and hosting tests).
The last checks reported `no leaks found`, `static analysis · semgrep` and
`✓ check passed`.

## 13 Dec · Social previews (UC1, UC2)

Added separate static cards for the landing page and test-token app on
coredano.onrender.com, including versioned JPEGs, icon fallbacks and alt text.
Both metadata tests pass (`pass 2`, `fail 0`). No new interface requests.

## 13 Dec · ADA calculator (UC1, UC2, UC3, UC7)

The slider starts at 0%. The locked ADA quantity stays fixed during a price
change. The USDCx value, coverage and shortfall move with the example price.
The chart uses the full existing range from a total loss to a doubling.
Verified mobile and desktop layouts and compared scenarios at both endpoints.
`just -f landing/Justfile check` ended with `pass 23`, `fail 0`.
No new interface requests.

## 13 Dec · ADA price slider (UC1, UC2, UC7)

The landing calculator starts at 0% and moves in 1% steps from −80% to +80%.
The slider fill and coverage scale follow its limits. At the example's endpoints,
the same 4,838.71 ADA covers 60% or 540% of the loan. Verified both ends,
the centered default and the missed-payment shortfall in the browser.
`just -f landing/Justfile check` ended with `pass 23`, `fail 0`.
No interface requests.

## 13 Dec · Offer choices (UC4, UC5, UC6)

The existing first step leads with borrower collateral and mentions all three
lending choices. The closed FAQ explains how a fresh offer differs from renewing
the same loan. Verified two lines of copy at 375px and 1280px.
`just check` ended with `✓ check passed`. After reordering the two sentences,
`just -f landing/Justfile check` ended with `pass 24`, `fail 0`.
No interface requests.

## 13 Dec · Lender wording (UC4, UC5, UC6)

The lender sentence now distinguishes a new offer from renewal of the same loan.
The first step fits in two lines at 1280px and three at 375px. The test checks
the wording and step count. All 24 landing tests passed and the root
`just check` ended with `✓ check passed`. No interface requests.
