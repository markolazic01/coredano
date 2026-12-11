# demo: devnet demo and end-to-end test

- `just demo [fresh]` / `just demo-down` (root) run `scripts/up.sh` / `scripts/down.sh`; logs and PIDs in `.run/` (gitignored). A healthy devnet on 8080 is reused; `fresh` restarts only a devnet the demo started; `demo-down` stops only recorded PIDs, never a pattern kill.
- `src/wallets.ts`: four deterministic devnet wallets (never on preprod). `src/setup.ts`: fund, delegate lenders, seed offers; each step is skipped when already done (`src/plan.ts`), so reruns are safe.
- `just e2e` (root): Playwright against a running demo; loans run in real time (~8 min). Tests create the offers they take.
- `just -f demo/Justfile check`: prettier, eslint, tsc, unit tests (`node:test` via tsx), audit. Needs `off-chain/dist` built.
