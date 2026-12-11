# demo: devnet demo and end-to-end test

- `just demo` / `just demo-down` (root) run `scripts/up.sh` / `scripts/down.sh`; logs and PIDs in `.run/` (gitignored).
- `src/wallets.ts`: four deterministic devnet wallets (never on preprod). `src/setup.ts`: fund, delegate lenders, seed offers.
- `just e2e` (root): Playwright against a running demo; loans run in real time (~8 min). Tests create the offers they take.
- `just -f demo/Justfile check`: prettier, eslint, tsc, audit.
