# AGENTS.md: coredano (YieldLoan)

YieldLoan is a peer-to-peer loan on Cardano: borrow a stablecoin against ADA, and the lender's interest is the collateral's staking rewards. There is no cash interest and no liquidation; a protocol-published price is read only when an offer is taken. Each side of a loan is a token. The source of truth is `spec/v1.md`.

## Components

| Dir | Role | Tool |
|---|---|---|
| `on-chain/` | validators; `build` writes `blueprint/plutus.json` | Aiken |
| `off-chain/` | SDK: transaction builders, codecs, deploy, faucet | TypeScript, MeshJS |
| `backend/` | indexer and REST API | TypeScript, Hono, SQLite |
| `frontend/` | web app | TypeScript, React, Vite |
| `devnet/` | local chain | Yaci DevKit |
| `demo/` | `just demo`, demo wallets, Playwright end-to-end test (DEMO.md) | TypeScript, Playwright |

A component may have its own short `AGENTS.md` with its commands. Read it when you work there.

## Rules

1. **Spec first.** Read the relevant `spec/*.md` section before changing a validator or transaction, and update the spec in the same change. If the code and the spec disagree, flag it; don't pick one silently.
2. **Interfaces are a contract.** Shapes shared between components live in `docs/v1/INTERFACES.md`; every rule, never-possible item and edge case, with the test file that covers it, is in `docs/v1/STATE_MACHINES.md`. Build against them, never against another component's source. To change one, change the doc first, in its own commit, then every component that uses the shape.
3. **Stay in your directory.** Each work stream owns its directories (`docs/v1/INTERFACES.md` section 0 says which). Don't edit others, so parallel branches merge cleanly.
4. **The blueprint and `.env` are the seams.** Read script bytes and shapes only from `blueprint/plutus.json`, which may be absent: degrade gracefully. Read connections from the root `.env`, and fall back gracefully when keys are blank. Never commit secrets.
5. **Done means `just check` is green**, in your component and at the root. Never weaken a lint rule, a threshold or a test to get there. The gate and the code rules: `docs/QUALITY.md`.
6. **Tests are part of the change, not a follow-up.** Each change ships in the same commit with the tests that cover it: a passing and a failing test for every rule, every state and edge case it adds or touches, and a regression test for every bug fix. If you find a gap in tests while working, close it in the same loop. Code without its tests is not done.
7. **Commit small**, Conventional Commits, with the rule ids (`SM-*`, `NP-*`, `EC-*`, `UC*` from `docs/v1/STATE_MACHINES.md`) in the body, and name each test after the id it covers. The v1 build plan is `spec/v1.md` section 11.
8. **Don't wait, stub.** If you need another stream's work, code against its interface with a fixture or mock behind an injected dependency, and move on.

## Commands (root)

```bash
just doctor   # toolchain check; setup from a fresh clone: README.md, Run it locally
just build    # on-chain first, so the blueprint exists
just test     # all tests, including the devnet integration test
just check    # the gate, about a minute: format, lint, types, tests, rule ids, architecture, budgets, deployments, audit, secrets, semgrep
just deep     # slow checks: validator mutation testing, long fuzzing, model-based and formal checks (nightly in CI)
just verify   # drives the real app on a running devnet stack (VERIFY_URL, default :5351), screenshots in demo/verify-artifacts/
just demo     # devnet demo on http://localhost:5173 (stop: just demo-down; test: just e2e)
just -f <dir>/Justfile --list    # a component's own targets
```

CI (`.github/workflows/check.yml`) runs `just check` on every push and pull request to `master`; `deep.yml` runs `just deep` nightly.

## How to work

While working, run the fast checks of the component you touch (`just -f <dir>/Justfile check`, or its lint and the tests you changed). Run root `just check` once before you commit; slow tiers once at the end.

- **Bug fix:** reproduce it, write the failing test named after its rule id, fix, `just check`.
- **Feature:** spec first (`spec/v1.md`, `docs/v1/STATE_MACHINES.md` rows with ids), then code and tests together.
- **Contract or transaction change** (`on-chain/`, `off-chain/src/yieldloan/tx/`): spec, then `just deep`, then the `interrogate` skill (`.claude/skills/interrogate/SKILL.md`) on the diff. Each finding it keeps comes with a command and its output and becomes a failing test named after its rule id. Update `on-chain/budgets.json` with `node scripts/check-budgets.mjs --update` only when a cost change is intended.
- **UI change:** `just verify` against a devnet stack and look at the screenshots.
- **A mistake that happens twice** gets a check, not a sentence here: architecture first, then a type, then a lint whose message names the fix, then a test. Show the check failing once on the real mistake, then add it to the table below.

## What enforces each rule

| Rule | Enforced by |
|---|---|
| Every `SM-`/`NP-`/`EC-`/`UC` id has a test in each layer its row names; named test files exist | `scripts/check-rule-ids.mjs` (just check) |
| Standard Cardano attacks are refused (`SEC-02`..`SEC-14`) | `on-chain/lib/yieldloan/tests/attacks.ak` |
| Every transaction the SDK builds passes the compiled scripts; every SDK refusal is a real script rejection | `off-chain/src/yieldloan/validator.model.test.ts` (fast-check, 50 runs in check, 5,000 in deep) |
| Value is conserved, collateral only reaches its rightful owner, one offer backs one loan, no position gets stuck | Quint model `off-chain/formal/yieldloan.qnt` (`just -f off-chain/Justfile formal`, in deep) |
| SDK rule math is fully tested | Stryker `off-chain/stryker.config.json` (deep) |
| Every validator condition is killed by some test | `scripts/mutate-onchain.mjs`, `on-chain/mutants.allow` (just deep) |
| Validator cost and size grow at most 5%; script at most 12 KiB | `scripts/check-budgets.mjs` + `on-chain/budgets.json`, `scripts/check-blueprint.mjs` |
| Deployed script hashes equal the current build | `scripts/check-deployments.mjs` |
| Our files and requests parse strictly; third-party responses stay tolerant with a reason | backend eslint (`z.object` banned), `backend/test/boundaries.test.ts` |
| Duplicated pure rules agree with the spec in every component | `docs/v1/vectors/*.json` + `vectors.test.ts` per component |
| Who may act in each phase × instant × holdings agrees across the SDK (`availableActions`), the backend (`actionsOf`) and the app's phases | `docs/v1/vectors/actions.json` (`node scripts/gen-action-vectors.mjs`, from spec 4.1/4.2) + `off-chain/src/actions.vectors.test.ts`, `backend/test/actions.vectors.test.ts`, `frontend/src/lib/position.matrix.test.ts` |
| Every enabled button is a transaction the SDK and the validator accept at that instant (margin, slot rounding), every accepted one has a button, every card has words | `frontend/src/lib/position.matrix.test.ts` (fast-check over fixture × payouts × stake × holdings × paused × boundary instants) |
| Deadline margin math lives only in `frontend/src/lib/position.ts` (`takeClosed`, `slotFloor`), so the book and the position page agree with the SDK | frontend eslint `local/use-deadline`, `frontend/src/lint.test.ts` |
| Component boundaries: frontend imports SDK types only, apps never import each other, nothing imports `on-chain/`, no cycles, no test code in product code | dependency-cruiser `.dependency-cruiser.cjs` (`just arch`, self-tested) |
| Dropdowns use `components/Select`; dates format only in `lib/format.ts`; errors reach the screen through `ErrorMessage`/`userMessage`; effects only in `src/app/` hooks or components | frontend eslint `local/*`, `frontend/src/lint.test.ts` |
| No dated breadcrumbs in comments | eslint `yieldloan/no-dated-breadcrumbs` |
| Layout: sheets fit the window, label rows don't wrap, background reaches the bottom | `frontend/src/styles.test.ts` (just check) and `just verify` (real browser) |
| Unpredicted user actions (bad amounts, back/forward, reload, resize, theme, wallet switches, Escape, double clicks, offline) never throw, log a console error, show undefined/NaN/null/Invalid Date/[object Object] or a negative or empty amount, blank the page, stay busy over 20 s, or leave a primary button doing nothing | `just -f demo/Justfile monkey [seed] [steps]` (seeded walk, `demo/monkey/properties.ts`; needs a stack) and `just -f demo/Justfile bombadil` (same properties, `demo/bombadil/spec.ts`) |
| After a wallet switch every page equals a fresh load with the new wallet (chip, your-side panels, actions, portfolio); two wallets racing for one offer get one loan and one "taken" | `demo/monkey/wallets.spec.ts`, `demo/monkey/race.spec.ts` (run by `monkey`) |
| A screen loads again after an offline blip (React.lazy keeps a failed chunk load) | frontend eslint bans `lazy` from react outside `src/app/lazyScreen.ts`; `src/app/lazyScreen.test.ts` |
| An open sheet is modal even when focus falls to `<body>`: page behind inert, Escape closes, Tab comes back | `frontend/src/components/controls.test.tsx` (Sheet) |
| A refused clipboard shows "Couldn't copy", never an uncaught rejection | frontend eslint bans `navigator.clipboard` outside `src/app/clipboard.ts`; `WalletButton.test.tsx` |
| Never kill the devnet or use a bare `git stash` | `.claude/settings.json` PreToolUse hook `scripts/hooks/guard-bash.sh` (tested by `scripts/guard-bash.test.mjs`) |

Judgment calls nothing enforces: comments only for rule ids, API contracts, external quirks and suppression reasons; plain words in the UI.

## Hard limits

Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it kills a running devnet. Use `just demo` / `just demo-down`. While a demo is running, use its devnet only through its APIs with your own wallets, and bind only the ports `docs/v1/INTERFACES.md` section 8 gives your stream. Never commit secrets or a filled `.env`. Don't use `git stash` (worktrees share it); commit work in progress instead.

## Cardano knowledge

Read `docs/CARDANO.md` first (one page of the facts this project depends on). Cardano tooling changes fast, so prefer the cardano-dev-skills references (`write-validator`, `review-contract`, `build-transaction`, `connect-wallet`, `query-chain`, `setup-devnet`) over memory. The local paths are in `docs/QUALITY.md`. MeshJS is pinned at 2.0.1: when the wallet and the contract code use one provider object, `submit()` clears the wallet's UTxO cache (`off-chain/Justfile`).
