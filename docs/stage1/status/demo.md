# Status: demo

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## E1 merge and wire the real SDK: done
- Merged onchain, sdk, backend, frontend (no conflicts). Backend and frontend use the SDK; mocks only in tests.
- Fixes found on the devnet: validity bounds capped at the forecast horizon (SDK); Yaci indexing by address, block time fallback, numeric reward amounts (backend); Node polyfills and a crypto shim for Mesh in the browser (frontend).
- Review: no critical/high/medium. Lows covered by new tests (borrower at the script, accept without or with spent Settings, zero principal at min_principal 0, cancel under paused Settings). Not fixed: grace not snapshotted into the Offer datum (design change).
- `just check`: `✓ check passed`

## E2 just demo: done
- `just demo` / `just demo-down`; 60 s epochs, 4 wallets, lenders delegated, 12 offers. Starts in about 3 min.

## E3 Playwright E2E: done
- `just e2e`: repay path, default and claim with lender rewards > 0, axe on 7 screens. `9 passed (5.2m)` on a fresh demo.

## E4 DEMO.md: done

Interface notes (already applied to INTERFACES.md): nullable view fields, `GET /api/chain/*`, `horizonMs`, demo env keys.
Open: lenderAprPct is null on Yaci (no pool history); script lenders cannot cancel through the SDK; on the devnet the indexer learns stake parts from offers, so a loan whose offer it never saw is missed.
