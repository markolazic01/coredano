# Status: backend

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## C1: done
- `just -f backend/Justfile check`: prettier, eslint, tsc clean; 11 tests pass; lines 98%; `npm audit` 0 vulnerabilities. Root gitleaks and semgrep on `backend/`: clean.
- New env keys (proposal for INTERFACES.md section 5): `FRONTEND_ORIGIN` (CORS, default `http://localhost:5173`), `BACKEND_DATA_DIR` (default `backend/.cache`), `POLL_INTERVAL_MS`, `LOG_LEVEL`.
- Uses `node:sqlite` (Node >= 24), so no native build.
