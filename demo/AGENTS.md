# demo: devnet demo, seeding and end-to-end tests

- `just demo [fresh]` / `just demo-down` (root) run `scripts/up.sh` / `scripts/down.sh`; logs and PIDs in `.run/` (gitignored). A healthy devnet on 8080 is reused; `fresh` restarts only a devnet the demo started; `down` stops only recorded PIDs, never a pattern kill.
- Every setting comes from `DEMO_*` env variables (`src/config.ts`). `DEMO_PROFILE=side` (`just -f demo/Justfile side`) runs a second copy on 5330/5331 with its own wallets and run dir, attached to the running devnet: it never starts, stops or restarts one. Check with `just -f demo/Justfile plan` (touches nothing).
- Seeding: `src/scenarios.ts` is the catalogue (offers for every end option and risk, positions in every state); `src/story.ts` decides the next step from the chain (pure, tested against `src/model.ts`); `src/seed.ts` runs it. Reruns only do what is missing.
- The v1 SDK is bound at run time (`src/sdk.ts`) against INTERFACES.md section 3; the REST shapes are guarded in `src/api.ts`.
- `just e2e` (root) or `just -f demo/Justfile e2e-side`: Playwright UC1 to UC9 and the edge cases (~15 min). Every UI name the specs use is in `e2e/ui.ts`; each spec file has its own wallets (`src/wallets.ts`).
- Generated docs: README's deployments table (`src/deployments.ts --write`) and DEMO.md's scenarios table (`src/docs.ts --write`); `check` fails when either is stale.
- `just -f demo/Justfile check`: prettier, eslint, tsc, unit tests (`node:test` via tsx), the two docs checks, shellcheck, audit.
