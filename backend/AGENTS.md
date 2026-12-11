# AGENTS.md: backend

Indexer and REST API (Hono, zod, pino, `node:sqlite`). The API shape is INTERFACES.md section 4; don't drift from it.

- `just -f backend/Justfile check` is the gate; `dev` runs API and indexer against `INDEXER_URL` from the root `.env`.
- Chain reads go through `ChainReader` (`src/chain/types.ts`); the SDK (`decodePosition`, `faucet`) is injected (`src/sdk.ts`). Tests use recorded fixtures in `test/fixtures/`, never a live chain or network.
- Requests are answered from SQLite or in-memory caches, never by a chain call.
- Validate every query and body with zod (`parseInput`); errors use `ApiError` and the documented shape.
- Log with the pino logger only; never log env values, mnemonics or project ids.
- Runtime data (SQLite, price cache) lives in `BACKEND_DATA_DIR` (default `.cache/`, gitignored).
