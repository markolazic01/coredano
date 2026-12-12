# off-chain: YieldLoan SDK, deploy, faucet

- `just check`: the gate (npm ci, prettier, eslint, tsc, vitest with coverage >= 85% of `src/yieldloan`, npm audit).
- `just test` unit tests · `just integration` devnet lifecycles (needs `just -f ../devnet/Justfile dev` and `just keygen`; ~5 min). They deploy the blueprint's validators, so the real rules judge every step.
- `just keygen` · `just deploy devnet` · `just faucet <addr> <usdc>` (node-only, read `../.env` and `off-chain/.env`).
- `src/yieldloan/`: the browser-safe SDK (`coredano-off-chain`): types, codecs, positions, fees, tx builders. Lint bans Node built-ins and `process` there.
- `src/deploy/`: node-only (`coredano-off-chain/node`): env, keygen, deploy, faucet.
- Builders take the script from the deployment's reference UTxO, never from the blueprint; only deploy reads `../blueprint/plutus.json` (the YieldLoan and Settings validators, both built by `on-chain/`).
- Unit tests inject a fake fetcher and evaluator (`src/yieldloan/test/`); never hit a chain.
