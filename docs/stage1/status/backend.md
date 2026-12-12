# Status: backend

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## C1: done
- `just -f backend/Justfile check`: prettier, eslint, tsc clean; 11 tests pass; lines 98%; `npm audit` 0 vulnerabilities. Root gitleaks and semgrep on `backend/`: clean.
- New env keys (proposal for INTERFACES.md section 5): `FRONTEND_ORIGIN` (CORS, default `http://localhost:5173`), `BACKEND_DATA_DIR` (default `backend/.cache`), `POLL_INTERVAL_MS`, `LOG_LEVEL`.
- Uses `node:sqlite` (Node >= 24), so no native build.

## C2: done
- `just check`: 46 tests pass, lines 88%, 0 vulnerabilities; semgrep clean.
- Script UTxOs are read by payment credential (`/addresses/script1.../utxos`) so active loans (script payment + lender stake) are found. Needs a provider that accepts a bech32 payment credential; untested against Yaci (fixtures only).
- Spender: `consumed_by_tx` from `/txs/{h}/utxos`, else a scan of the script's recent transactions. Repay vs claim is told apart by block time vs `defaultFrom` (spec, Repay/Claim default).
- The SDK is loaded at runtime from `off-chain/dist/{index,node}.js` (`decodePosition`, `faucet`); missing exports disable the indexer or faucet instead of crashing. Integration: build the SDK first.

## C3: done
- `just check`: 70 tests pass, lines 95.5%, 0 vulnerabilities; semgrep clean. `GET /api/offers` with 1,000 rows: about 9 ms (test budget 50 ms).
- Interface notes (please confirm or fold into INTERFACES.md section 4):
  - `minLoanSize` is a percent (30, 40, 50); `term` is the longest `durationMs` wanted. Expired offers are hidden.
  - `loanSizePct` and `lenderAprPct` are `null` until a price (and, for APR, a staking yield) is known. APR = (collateral USD × staking APY + annualised repay premium) ÷ principal, tUSDC at $1.
  - `expiresAt` is `null` on a loan whose offer the indexer never saw. `openedAt` = `defaultFrom - graceMs - durationMs` (spec, Time).
  - `rewardsEarnedLovelace` is an estimate: network APY × collateral × time locked. Real per-credential rewards are `GET /api/rewards`.
  - `GET /api/health` `tip` is `null` before the first sync. Routes needing the deployment answer 503 `not_deployed` without one.

## C4: done
- `just check`: 94 tests pass, lines 99.6%, 0 vulnerabilities; semgrep clean.
- Price: CoinGecko `market_chart`, 5 min in memory, saved to `BACKEND_DATA_DIR/ada-price-<days>d.json`; offline falls back to the saved copy, else 503 `price_unavailable`. `days` 1..365.
- Staking yield: sums `/pools/{id}/history` rewards and active stake per epoch (one call per pool, hourly, kept in SQLite). `epochs` 1..30. Yaci may not serve pool history; then points are empty and `lenderAprPct` is null.
- `GET /api/rewards?stake=` accepts a reward address, a base address or a 28-byte hex hash. Only credentials that appear as a lender stake are tracked (refreshed every 5 min); others return zero.

## C5: done
- `just -f backend/Justfile check`: 115 tests pass, lines 99.7%, 0 vulnerabilities. Root: gitleaks clean; semgrep on `off-chain backend` exits 0. Smoke run of `src/main.ts`: health, 503s and CORS answer as documented.
- Faucet: injected SDK `faucet(deployment, address, { usdc, lovelace? })`; 1,000 tUSDC, plus 1,000 tADA on the devnet only. Limits: 2 per address and 10 per IP an hour (in memory, peer IP, proxy headers not trusted). Errors: 400, 429 `rate_limited`, 503 `not_deployed` / `faucet_unavailable`, 502 `faucet_failed`.
- Submit: `{ cbor }` hex, at most 16 KiB; relayed through the chain reader's `POST /tx/submit` (not the SDK: INTERFACES.md section 3 has no submit). Ledger rejection: 400 `submit_rejected` with the reason; unreachable: 502; no `INDEXER_URL`: 503. 30 per IP a minute.
- Root `just check` bug (coordinator's Justfile, not changed here): `existing=$(for d in ...; do [ -d "$d/src" ] && echo "$d"; done)` exits 1 under `set -e` when the last dir (`frontend`) has no `src/`, so the root gate fails right after gitleaks. Fix: append `|| true` inside the substitution, or `[ ! -d ... ] || echo`.

## States (dangling-state fixes): done
- Indexer: a named state machine (`src/indexer-status.ts`: idle(reason) | starting | synced | error, reported with `stale`), exposed in `GET /api/health` `indexer` and as `syncing` on the lists (API-1). Deployment re-read on every tick (IDX-7); a new deployment or a reset chain clears every chain-derived table, rewards and yields included (IDX-5, IDX-6); a block the provider can't find is an error, not a fork (IDX-5); the fork search covers all kept blocks.
- Spenders: never guessed. Unknown spender: the row stays live (IDX-3, LC-05); the address scan pages back to the creating tx. A vanished offer is followed through its spender's outputs: accepted, then repaid or claimed, or cancelled when the NFT is burned (LC-03). Events always name a real tx.
- Loans the store never saw (Yaci): lender stakes come from the script address's transaction history, kept in `lender_stakes` with a cursor (IDX-1, LC-04). A known position that stops decoding is kept and counted (IDX-4). Tip re-read after the scan; writes and the block in one transaction (IDX-8).
- Views: `OfferView.status` open | expired | cancelled and `closedAt` (LC-09, LC-01, API-2); `openedAt` stored from the accept tx (LC-08); status follows the chain clock (LC-13).
- Price: `{ points, fetchedAt, stale }`, `adaUsdAt`, two upstream series only, 503 `price_unavailable` for `minLoanSize` without a price (PRICE-1, PRICE-2). Jobs retry after a failure or an empty result, 10 s doubling (JOB-1), `STAKING_REFRESH_MS`.
- Faucet and submit errors classified (FAU-1, SUB-1); no deployer key: faucet 503 at boot; proxy 504 `chain_timeout` (SUB-2); taken port: logged, exit 1 (DEMO-1).
- Model-based tests (fast-check): indexer status, indexed position lifecycle, price cache. Interface changes (additive, pre-approved) are in INTERFACES.md sections 4 and 5.
- Not fixed: LC-15 (live Settings in /api/config) needs an SDK export to decode the Settings datum from CBOR, and the SDK reads Settings at the fixed deployment ref anyway.
