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
