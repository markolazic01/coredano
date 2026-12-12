# Status: frontend

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## D1 done
- Vite 8, React 19, react-router 8, TS 6.0 (typescript-eslint needs <6.1), ESLint 9 (jsx-a11y needs ≤9), Vitest 5. All pins exact.
- `frontend/Justfile`: build, test, dev, dev-mock, check, clean. Env read from the root `.env` (`envDir: ".."`), VITE_* only.
- Check tail: `Lines 100% · npm audit: found 0 vulnerabilities`; root `just check`: `✓ check passed`.

## D2 done
- `src/lib/api/client.ts` parses every response with zod (amounts → bigint, ISO → ms); MSW handlers for all section 4 routes; `just -f frontend/Justfile dev-mock` runs without a backend.
- Check tail: `Lines 98.41% · found 0 vulnerabilities`.
- Interface questions for E1 (section 4 is ambiguous):
  1. `OfferView.lender.stake`: a stake address string or a `Credential`? The client accepts both.
  2. `OfferView.principal`: assumed `AssetId` `{ policyId, assetName }`.
  3. `GET /api/offers?term=`: assumed milliseconds, exact match.

## D3 done
- `WalletAdapter`/`ConnectedWallet` in `src/lib/wallet/types.ts`. CIP-30 through Mesh `BrowserWallet` (lazy-loaded, network id checked, CIP-30 decline → `sign-declined`). Devnet demo wallets through Mesh `MeshWallet`, behind a literal `VITE_NETWORK === "devnet"` check so preprod builds drop them.
- `TxBuilders` (`src/lib/tx/builders.ts`) is injected through `src/app/deps.tsx`; mocks for now.
- Check tail: `Lines 98.31% · found 0 vulnerabilities`.
- For E1/E2: (1) wrap the SDK builders in a `TxBuilders` adapter that maps `OfferView`/`LoanView` to `Position`. (2) the demo wallets read `VITE_DEMO_WALLETS` (JSON `[{label, words}]`) and `VITE_INDEXER_URL` (default `http://localhost:8080/api/v1`) from the root `.env`; `just demo` should write them, devnet only. (3) Only `@meshsdk/wallet` is a dependency: `@meshsdk/core` 2.0.1 pulls `@meshsdk/provider` → `@utxorpc/sdk` → `undici` with 2 high advisories, which fails `npm audit`.

## D5 done
- `src/app/tx.tsx`: review dialog (plain lines from `src/lib/tx/summary.ts`: lock, get, fee, repay, by, where rewards go) → sign → `POST /api/submit` → pending toast → polls the backend until the tx hash shows (`GET /api/positions/:name` events, or `GET /api/offers` for a new offer) → refresh every screen. Declines and missing collateral stop before submit, with a plain message and a details toggle.
- Check tail: `Lines 98.85% · found 0 vulnerabilities`.
- For E1: `protocolFee` is mirrored from spec/yieldloan.md, Fee (`src/lib/tx/summary.ts`); swap for the SDK's at integration. Assumes `GET /api/positions/:name` still answers after a position closes (its events show the closing tx).

## D4 done
- Screens: How it works (flow, roles, cost-per-year bars from the live staking yield), Borrow (lock, loan size 30/40/50, term → you get / repay / by / cost / liquidation: never; 180-day ADA price with the at-risk line), My loans (repay, claim, cancel), Lend (offer form, "you earn ≈ yield ÷ loan size", staking yield per epoch, my loans, "Another address (planned)" disabled), Market (tiles, offers table, on-offer-by-loan-size bars), Crash test (slider; typical loan liquidated at −50%), Earn "coming soon". Each route is its own chunk.
- Tests: every screen against the MSW mocks (ready, loading, empty, error, no wallet); `fast-check` properties on loan math (seed 42).
- Check tail: `Lines 98.87% · found 0 vulnerabilities · ✓ preprod bundle has no demo wallets`; root `✓ check passed`.
- Bundle (gzip): app 131 kB; each screen ≤ 2 kB; Mesh (≈1.4 MB) loads only when the wallet picker opens; MSW only under `dev-mock`.
- Not done: Playwright + axe e2e (QUALITY.md test layers) — best added in E2 against the running demo. No real-data source exists for other protocols' rates, so the cost chart compares loan sizes, not competitors.

## V2 done: UX spec rebuild with explicit states (branch s1/states-frontend)
- Pages cut to three: `/` Borrow (promise, stat line, ask bar, Best for you, offer book), `/lend` (4 fields, live readout), `/portfolio` (Needs action, Borrowing, Lending, History). Earn is a "Soon" pill. `/borrow`, `/market`, `/earn` → `/`; `/loans` → `/portfolio`; `/crash-test` → `/lend`. Plus `/positions/:name` (ROUTE-2) and a NotFound / route-error page (ROUTE-1). Removed: How it works page (now the `?` sheet), Market, Crash test, My loans, charts.
- Look: `src/tokens.css` (the spec's tokens, fonts self-hosted through @fontsource: Bricolage Grotesque, Inter Tight, JetBrains Mono), the kept-seed mark (`public/favicon.svg`, `Mark`), layouts and copy from the signed-off V2 mockups.
- States as reducers / unions, each with tests: `lib/tx/machine.ts` (review, working steps, declined, taken, error, tracking: confirming, slow, unknown, done, dropped; stale flows ignored; tracked txs persisted in sessionStorage), `lib/wallet/machine.ts` (disconnected, restoring, discovering, listed, none-found, load-failed, connecting, connect-error, connected + issue wrong-network / locked / account-changed), `lib/offerBook.ts` (fillability reasons in spec order, Best-for-you sort, filter), `lib/lendForm.ts`, `lib/portfolio.ts` (phase from the clock). fast-check: model-based run of the tx reducer (`fc.commands`), filter/sort/fillability model, loan maths, terms, funds, wallet attempts.
- Gaps closed: TX-1 (flow ids), TX-2 (pending names lock actions, "Being filled…"/"Pending"), TX-3 (build/sign timeouts, Stop waiting abandons without submitting), TX-4 + SUB-3 + LC-10 (poll `/api/chain/txs/{hash}` and the index; dropped only after validity + 3 min; 502 `submit_failed` → "outcome unknown" tracked by the locally computed tx hash, re-sign locked), TX-5 (sessionStorage resume, silent wallet reconnect via `isEnabled`), TX-6 (connect inside the sheet, config error with Retry), ERR-1, FORM-1 (20 s polling, race ending, "Taken a moment ago"), FORM-2 (spec book: ADA shortfall per row; Lend balance check), FORM-3, FORM-4 (every listed offer is borrowable from the book), LOAN-1, LOAN-2, WAL-1..6 (devnet lists demo wallets only), DATA-1 (15 s request timeout, Retry, keep last data), DATA-2 (health bar), DATA-3 (estimate label), ROUTE-1, ROUTE-2.
- Check tail: `Lines : 99.06% ( 740/747 ) · found 0 vulnerabilities · ✓ preprod bundle has no demo wallets` (298 tests).

### UX spec acceptance checklist (section 12)
- [x] 3 tabs + Earn "Soon"; old routes redirect.
- [x] First-timer states "staking rewards pay the loan, no liquidation" within 30 s (promise block, Best for you cost line).
- [x] Terms 1/3/6/12 m + Custom to `maxDurationMs`; demo terms devnet-only. [ ] A 12-month offer posted and filled on devnet: left to the final Verify (e2e) step.
- [x] Every unfillable row shows a numeric reason; balance = collateral + 1 ADA shows "Need 1 more ADA"; missing collateral UTxO flagged.
- [x] Filter switch works, persists, shows hidden count + "Show".
- [x] Borrow ≤3 clicks; sheet shows before→after, dates, no-liquidation line.
- [x] Lend ≤4 fields; live APR, walk-away price, riskier chip.
- [x] Portfolio: countdown, disabled "Repay opens {date}", .ics, Claim/Cancel.
- [x] All section 3 states render; no "Loading…" on pages (skeletons after 150 ms).
- [x] Stepper: success, declined, race, slow paths; done only when indexed.
- [~] Motion per section 8 in CSS (press, rise, sheet, toast, ring, sway, shake, shimmer); reduced motion removes transforms and loops. Deviation: no `motion/react` dependency (layout-animated row reflow and digit roll are a fade/rise instead).
- [x] Only `tokens.css` colours/fonts; anti-slop rules pass.
- [ ] Lighthouse a11y ≥95, keyboard-only borrow, CLS ≈ 0: not measured here (needs the running app; axe e2e in the Verify step). Focus trap, Esc, focus return, switch/radiogroup/aria-sort/live regions are tested.

### Deviations (spec vs mockup)
- Loan size chips 30 · 35 · 40 · 45 · 50 % (mockup) instead of 30 · 40 · 50 + Other (spec): every term default is a chip, so no "Other".
- The book's "Lender earns" column is left out, as in the mockup.

### Interface notes (additive, applied to INTERFACES.md in the same commit)
- `GET /api/config` may add `paused: boolean`; the frontend shows the paused banner and "Loans paused" pills when true. Backend: expose it from the Settings datum.
- `GET /api/health` may add `indexer: { state, lagSlots }` (API-1); the frontend also falls back to tip age (> 5 min = "Catching up").
- `OfferView.status` (LC-09) optional; a non-open status counts as expired.
- `GET /api/chain/txs/{hash}` must stay in the proxy allowlist (200 on chain, 404 before): the frontend polls it after submit.
- `params.maxValidityMs` is read when present (fillability: `now + maxValidityMs < expiresAt`; tx deadline); without it the frontend assumes 15 min.
