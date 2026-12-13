# off-chain: YieldLoan SDK, deploy, faucet, price updater

- `just check`: the gate (npm ci, prettier, eslint, tsc, vitest with coverage >= 85% of `src/yieldloan`, npm audit).
- `just test` unit and model tests · `just integration` devnet flows (`test/v1/`, `dn/flows`; needs `CARDANO_NETWORK=devnet`, `INDEXER_URL`, `YACI_ADMIN_URL`, `DEPLOYER_MNEMONIC`; ~6 min). They deploy the blueprint (`YIELDLOAN_BLUEPRINT` overrides the path), so the real rules judge every step.
- `just keygen` · `just deploy devnet|preview|preprod` · `just faucet <addr> <usdc>` · `just faucet-address` · `just fund-faucet [usdc] [ada]` · `npx tsx src/deploy/cli.ts price` (one updater round) — node-only, read `../.env` and `off-chain/.env`.
- `src/yieldloan/`: the browser-safe SDK (`coredano-off-chain`, INTERFACES.md section 3): types, codecs, ids, chain reads, rules, clock, money, builders in `tx/`. Lint bans Node built-ins and `process` there.
- `src/deploy/`: node-only (`coredano-off-chain/node`): env, keygen, deploy, faucet, price updater.
- Builders take scripts from reference UTxOs (loan, price, admin) or inline (the per-position stake script, from the template); only deploy reads the blueprint.
- Builders refuse early with a `YieldLoanError` code (`errorCopy` gives the UI text). With `evaluator: null` every redeemer carries `DECLARED_BUDGET`.
- Tests (`src/yieldloan/test/`): `FakeChain` is an in-memory ledger; `check.ts` is an executable mirror of the validator rules (STATE_MACHINES.md); `scenario.ts` builds, checks and applies. Model tests are named by rule id (`SM-T04 ...`): a passing build and a failing one (builder refusal or a mutated transaction the mirror rejects).
- `validator.model.test.ts`: the SDK against the compiled scripts (fast-check `fc.commands`, MeshJS `OfflineEvaluator`): every built transaction must pass, every refusal that is a validator rule is forced and must fail. 50 seeded runs in `check`, 5,000 in `just deep`.
- `just formal`: the protocol model `formal/yieldloan.qnt` (Quint 0.35.0; invariants name their rule ids). `just deep` also runs Stryker on the SDK rules (`stryker.config.json`).
