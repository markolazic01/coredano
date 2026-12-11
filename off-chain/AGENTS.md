# off-chain: YieldLoan SDK, deploy, faucet

- `just check`: the gate (npm ci, prettier, eslint, tsc, vitest with coverage >= 85% of `src/yieldloan`, npm audit).
- `just test` unit tests · `just integration` devnet lifecycles (needs `just -f ../devnet/Justfile dev` and `just keygen`; ~5 min). They use the always-succeeds stand-in unless `YIELDLOAN_REAL_VALIDATOR=1`.
- `just keygen` · `just deploy devnet` · `just faucet <addr> <usdc>` (node-only, read `../.env` and `off-chain/.env`).
- `src/yieldloan/`: the browser-safe SDK (`coredano-off-chain`): types, codecs, positions, fees, tx builders. Lint bans Node built-ins and `process` there.
- `src/deploy/`: node-only (`coredano-off-chain/node`): env, keygen, deploy, faucet.
- `settings/`: Aiken project for the Settings UTxO (ContractsLibrary `reference_mint`/`reference_spend`) and a test-only always-succeeds stand-in. Its `plutus.json` is committed; rebuild with `just settings`.
- Builders take the script from the deployment's reference UTxO, never from the blueprint; only deploy reads `../blueprint/plutus.json`.
- Unit tests inject a fake fetcher and evaluator (`src/yieldloan/test/`); never hit a chain.
