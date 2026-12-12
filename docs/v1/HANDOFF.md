# v1 build: handoff for the next person or agent

Read this first if you are picking up the v1 build. It is kept current at each checkpoint.

## Goal
Ship YieldLoan v1 as specified in `spec/v1.md` (product, state machines, use cases UC1–UC10, edge cases, build plan in section 11). The owner decided everything in that spec. No backwards compatibility with stage 1 is required; the old demo lives on branch `s1/v2`.

## Where things are
| What | Where |
|---|---|
| Spec (source of truth) | `spec/v1.md` |
| Interfaces between components | `docs/v1/INTERFACES.md` |
| State-machine checklist (SM-*, NP-*, EC-*), each with the test that must cover it | `docs/v1/STATE_MACHINES.md` |
| Risk labels and back-test | `docs/v1/backtest/` (`risk.py` generates `risk.json`) |
| Per-stream status and interface requests | `docs/v1/status/<stream>.md` |
| Vote-split trial (proven on devnet) | branch `trial/vote-split` (local), `trial/vote-split/` |
| Build orchestration script | `docs/v1/orchestration/workflow.js` (Claude Code Workflow tool) |
| Checkpoint script | `docs/v1/orchestration/checkpoint.sh` |

## Branches (all pushed to origin)
- `v1/integration`: frozen interfaces; streams merge here; becomes `master` when green.
- `v1/onchain-loan`, `v1/onchain-stake`, `v1/sdk`, `v1/backend`, `v1/frontend`, `v1/demo`: one per stream (spec section 11), cut from `v1/integration`.
- `wip/v1-<stream>`: force-pushed snapshot of each stream's UNCOMMITTED work every 10 minutes (parent = the stream branch head). To recover: `git checkout -b v1/<stream>-resume origin/wip/v1-<stream>`.

## How to continue
1. For each stream, compare `origin/v1/<stream>` with `origin/wip/v1-<stream>` and its `docs/v1/status/<stream>.md`; finish what is missing against the spec and the checklist. A stream is done when its component `just check` is green and every rule it touches has a passing and a failing test.
2. Integrate (spec 11, step 2): merge the stream branches into `v1/integration` in the order on-chain-stake, on-chain-loan, sdk, backend, frontend, demo; rebuild the blueprint; root `just check` and `just test` green; run the e2e specs (UC1–UC9) on ports 5310/5311 against a separate deployment file on the devnet.
3. Verify (step 3): state-machine audit (every checklist id has passing and failing tests), security review, UX walk-through; fix with a regression test each.
4. Land (step 4): merge `origin/master` in, everything green, then push `v1/integration` to `master`.

## Rules that protect the live demo
- The owner presents from `../coredano-demo` (devnet 8080/10000, backend 8787, frontend 5173). Never touch it; never start, stop or reset a devnet; never run a bare `yaci-devkit` command; never run `just demo` / `just demo-down`.
- Use the running devnet only through its APIs, with new wallets. Bind ports 5300–5399 only.
- Never use git stash; never commit secrets or a filled `.env`.

## Status log
- 2026-12-12 15:46 UTC: interfaces frozen (`7e9031a`).
- 2026-12-12 16:07 UTC: six streams building; on-chain loan, stake/price and demo seeding have commits; SDK, backend and frontend have large uncommitted work (snapshotted to `wip/*`). Note: `frontend/test-results/` is not yet gitignored.
- 2026-12-12 16:36 UTC: integration: merged all six stream branches into `v1/integration` with no conflicts. Next: rebuild the blueprint, swap stubs for real blueprint/SDK, get root `just build/check/test` green.
- 2026-12-12 16:45 UTC: integration: on-chain, off-chain, backend, frontend, demo component gates green with the real blueprint; `devnet/scripts/devnet-test.sh` gets an attach mode so `just test` uses a running devnet instead of starting one. Next: type the frontend SDK adapter against the real SDK, deploy to devnet as `deployments/devnet-v1.json`, run backend 5310 / frontend 5311, seed, e2e UC1-UC9.
- 2026-12-12 16:50 UTC: integration: IR-1 accepted, `DEPLOYMENT_FILE` honoured by SDK deploy and backend (`8ef108d`). Next: frontend SDK adapter typed against the real SDK, UI contract (IR-2) check, devnet deploy to `deployments/devnet-v1.json`.
- 2026-12-12 16:47 UTC: integration: fixed the devnet deploy (admin never registered on Yaci) and non-hermetic loadEnv tests (`4ff33be`); v1 deployed to the running devnet in `deployments/devnet-v1.json` (gitignored). Next: side stack on 5310/5311 (`DEMO_PROFILE=side DEMO_BACKEND_PORT=5310 DEMO_FRONTEND_PORT=5311 DEMO_DEPLOYMENT=deployments/devnet-v1.json DEMO_RUN_DIR=demo/.run-int DEMO_WALLET_NAMESPACE=yieldloan-int1 sh demo/scripts/up.sh`), seed, e2e.
- 2026-12-12 16:55 UTC: integration: demo SDK seam gets the demo chain env (seeding was reading a preprod root .env); frontend SDK adapter proven against the real SDK types at compile time (`18a106f`). Seeding running on 5310. Next: e2e UI contract (demo/e2e/ui.ts vs the frontend), e2e UC1-UC9.
- 2026-12-12 17:10 UTC: integration: seeding fixes (page size, signer collateral), IR-2 card ids, spec transfer copy (`3d50d2a`). Next: reseed on 5310/5311, adapt demo/e2e/ui.ts to the frontend's sheets and forms, run e2e.
- 2026-12-12 17:40 UTC: integration: CRITICAL fix `731edd9`: MeshJS applyParamsToScript cut the loan's 2.9 KB stake template to 64 bytes, so every Create failed SM-C05 on chain; SDK now applies parameters itself (off-chain/src/yieldloan/flat.ts). Next: redeploy devnet-v1 (new loan hash), seed, e2e.
- 2026-12-12 17:55 UTC: integration: v1 redeployed (loan `94e06c79`) and all 17 seed scenarios landed on the devnet with the real validators (create, take, repay, repost, claim, notice, transfer, close). Stack up on 5310/5311. Next: e2e UC1-UC9.
- 2026-12-12 17:20 UTC: integration: fast e2e (21) running on 5310/5311; fixed UC4/UC6/UC7 (strict-mode copy asserts, spec renewable headline) and they pass on rerun (`4fa0da4`). Next: rerun the remaining failures only, then root `just check`/`just test`, final e2e.
- 2026-12-12 17:44 UTC: integration: Connect dialog scrolls, e2e UI contract completed (done headings, groups, devnet day counts), 60 s action timeouts, top-up retry (`e73164c`). Next: rerun the still-failing flows specs with `--last-failed --no-deps`, then the @price project, then root check/test. Never run frontend `just check` while vite on 5311 is up: its `npm ci` breaks the dev server.
- 2026-12-12 17:55 UTC: integration: all 19 flows e2e tests pass on 5310/5311 (across targeted reruns); collateral pick fixed in the frontend (`3038ef4`). Next: the @price project (`--project=price --no-deps`), root check/test, final fast-suite run.
- 2026-12-12 18:06 UTC: integration: all 21 fast e2e tests pass on 5310/5311 (targeted reruns), price project serialized (`8c40646`). Next: root just build/check/test, restart vite on 5311 after check's npm ci, one final fast-suite run, stop the stack.
- 2026-12-12 18:12 UTC: integration: root `just check` green (`420ef1e`); final fast e2e and `just test` steps running. Next: stop the 5310/5311 stack, report.
- 2026-12-12 18:23 UTC: integration: DONE. Root `just check` green, `just test` steps green (devnet attach), final fast e2e 21/21 passed in 10.2 min on 5310/5311; stack stopped. Next: verify phase (audits).
- 2026-12-12 18:40 UTC: fix round: SEC-01 on-chain fix (SM-P04) and F7 sm_st01 rename committed (`40347e6`), QA report added. Next: SDK (SetPayouts bound, Settings builder IR-3, dn/neg, dn/flows), backend QA-4/QA-5, frontend owner UI decisions + QA-2/3, F5, e2e QA-6, final checks.
- 2026-12-12 19:03 UTC: fix round: backend QA-4/QA-5 (`a9c4ae8`) and SDK SEC-01 bound, Settings builder IR-3, dn/neg 24/24 green on devnet committed. Next: dn/flows rerun (main + pause), frontend owner UI decisions, e2e, docs, final checks.
- 2026-12-12 19:08 UTC: fix round: frontend owner UI decisions + F5/QA-2/QA-3/QA-5 committed (519 unit tests green). Next: e2e helpers, docs, dn/flows confirm, final checks.
- 2026-12-12 19:19 UTC: fix round: e2e/demo follow the owner UI decisions, QA-6 exact chip match, EC-13 moved to dn/flows (demo unit 99/99). Next: docs (spec 7, STATE_MACHINES, PRODUCT_BRIEF, INTERFACES), dn/flows confirm, final checks.
- 2026-12-12 19:22 UTC: fix round: docs: spec 7, brief, STATE_MACHINES dn map, status interface notes committed. Next: dn/flows confirm, screenshots, final checks.
- 2026-12-12 19:25 UTC: fix round: screenshots re-shot (34, axe in Chromium). Next: dn/flows confirm, final just check / just test / e2e.
- 2026-12-12 19:32 UTC: fix round: dn/flows 8/8 and dn/neg 24/24 green on the devnet with the real validators. Next: root just check, just test, e2e fast + @full.
- 2026-12-12 19:35 UTC: fix round: root just check caught the loan validator at 12397 B (> 12 KiB gate); traces shortened, now 12278 B (hash 943ccbb0). Rerunning root just check.
- 2026-12-12 20:18 UTC: fix round: frontend tests steadied under load (paste long addresses; confirmed start after config). Rerunning root just check.
- 2026-12-12 20:27 UTC: fix round: just test: dn/neg 24/24; dn/flows lost a UTxO race with dn/neg (shared deployer) — integration files now run serially. Rerunning just test.
- 2026-12-12 20:50 UTC: fix round (resumed, no devnet): SEC-01 follow-through in the backend actions and the app's Change payouts button (`2c789c6`), F3 failing cases as frontend action-layer tests + note in STATE_MACHINES (`cb86af3`), DEFAULT_POOL for the owner's default-pool decision (`88a6cd7`). Next: fast gates only (root just check, component unit tests); no devnet, no e2e.
- 2026-12-12 21:05 UTC: fix round DONE. Fast gates green on HEAD `82c66bc`: root `just check` (aiken 4983 checks, off-chain 228, backend 436, frontend 526, demo 99, gitleaks, semgrep; loan validator 12278 B, hash 943ccbb0). Devnet suites last green 19:32 (dn/flows 8/8, dn/neg 24/24), not rerun; `@full` e2e not run (STATE_MACHINES.md section 2 says which layers cover them). Next: ui-clean step runs the fast e2e once.
- 2026-12-12 20:55 UTC: review 2 item 1 (critical, unrepayable offers): Create requires `min_reserve` = 3 ADA and bounds KeepLending `until` (SM-C06); loan traces shortened, loan validator 11600 B (hash ba350d4d); SDK reserve >= floor and buildTake refuses an unrepayable offer; backend hides offers below the floor; dn/neg SM-C06 added (devnet run pending). Next: Settings cap, Close/Burn, notice floor, stake payee ADA-only, price admin, apply delays.
- 2026-12-12 20:58 UTC: review 2 items 2-3 (Settings): treasury_share_bps <= 2000, notice_ms >= 60000, Close and Burn refused in validators/settings.ak (SM-ST02, SM-ST04); SDK settingsProblem mirrors it. Next: stake payee ADA-only, price/check.ak removal, price admin, apply delays.
- 2026-12-12 20:58 UTC: review 2 item 3 (stake): payee and treasury outputs of a withdrawal must hold only ADA (SM-S11); blueprint rebuilt (stake 2938 B, settings 4261 B). Next: price/check.ak removal, price admin, apply delays.
- 2026-12-12 20:58 UTC: review 2 item 4: unused lib/price/check.ak and its 18 tests removed (Take's price check is lib/yieldloan/settings.ak, covered by oc/take). Next: price admin, apply delays.
- 2026-12-12 21:05 UTC: review 2 items 2-4 (keys, delays, docs): the price record gets its own admin (`priceAdmin`, PRICE_SIGNER_MNEMONIC; keygen writes it; never a protocol admin member); backend and demo sign prices with that key only; testnet apply delays Settings 1 d / price 5 min, devnet 0; README, DEMO, INTERFACES, STATE_MACHINES (SM-PR05) and spec 13 (known limitations: legacy pre-registration, 100%-margin pool, 1-ADA treasury minimum) updated. Next: root just check, redeploy devnet-v1.json, dn/neg new tests, reseed 5310/5311.
- 2026-12-12 21:13 UTC: review 2 DONE. Root `just check` green (aiken 4978 checks, off-chain 238, backend 438, frontend 526, demo 101, gitleaks, semgrep; loan 11600 B hash ba350d4d, stake 99b0826d, settings ed600142). Redeployed to the running devnet as deployments/devnet-v1.json (loan 06360387, priceAdmin b05a5174 separate from admin 9766d287) with a fresh devnet deployer and price key in this worktree's off-chain/.env (the old deployer line is kept commented). dn/neg: the 2 new tests (SM-C06, SM-PR05) green, each refused twice; the other 24 not rerun. Side stack UP on 5310/5311 (DEMO_PROFILE=side, DEMO_RUN_DIR=demo/.run-int, wallets yieldloan-int1): 17/17 scenarios seeded on the new contracts, price keeper running. Next: the single e2e run.
- 2026-12-12 22:12 UTC: land (worktree v1-land, from a47de37; origin/master already an ancestor, no merge): root `just build` and `just check` green; `just test` green with its devnet step run in attach mode by hand (aiken 4978, off-chain 238, dn/flows + dn/neg 34/34); fast e2e flows 17/17 green on own backend 5313 / frontend 5312 after the wallet chip selector fix (`65ff4ad`); the 2 @price tests need the 5310 stack's price keeper (v1-integration/demo/.run-int). Next: run the @price project, then push HEAD to master.
- 2026-12-12 21:51 UTC: redesign foundation: tokens, design.css, shell (logo, sliding nav, page slide), 15 shared components with tests, ADA history asset; frontend just check green (697 tests). Screens not restyled: next, agents A (Borrow + price sheet + TxSheet), B (Lend), C (Portfolio + Position + sheets) per docs/v1/design/README.md.
- 2026-12-12 23:25 UTC: redesign integration DONE on HEAD `a3e14b2`: `v1/ui-borrow`, `v1/ui-lend`, `v1/ui-portfolio` merged into `v1/integration`; root `just check` green (aiken 4978 checks, off-chain 238, backend 438, frontend 733, demo 101, gitleaks, semgrep); fast e2e 19/19 green on 5310/5311 against devnet-v1 (first run 4 passed, failures fixed in `00cfc50` and `77888dc`, then only the failed specs rerun: 9 + 4 flows, 2 price); screenshots re-shot (46). The 5310/5311 side stack was already up and is left running (not started by this step); frontend `just check` ran `npm ci` under its vite, so restart it before the next e2e. Not pushed. Next: owner decides on push.
