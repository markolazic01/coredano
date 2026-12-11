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
