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

## States (dangling-state fixes): done
- DEMO-1: `just demo` reuses a healthy devnet on 8080 (deploy skipped when its reference script is on chain), fails fast on anything else holding 8080, 8787 or 5173; `just demo fresh` restarts only a devnet this demo started. `demo-down` stops only recorded process groups and the devnet PIDs recorded at start; the `pkill -f ~/.yaci-cli/` path is gone. The backend exits 1 with a clear log on a taken port.
- DEMO-2: setup reads each wallet's state (balance, collateral UTxO, tUSDC, delegation, open offer terms) and does only what is missing (`src/plan.ts`); every step logs done or skipped.
- DEMO-3: the price wait reports the last answer: backend down, `not_deployed`, or no price; `devnetPool` checks `res.ok`.
- Tests: `node:test` + fast-check model test of interrupted reruns (`src/plan.test.ts`), now part of `just -f demo/Justfile check` (green). The shell scripts were syntax-checked only: no devnet was started here.
