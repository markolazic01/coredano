# AGENTS.md: coredano (YieldLoan)

YieldLoan is a peer-to-peer loan on Cardano: borrow a stablecoin against ADA, and the lender's interest is the collateral's staking rewards. There is no oracle and no liquidation. The spec in `spec/` is the source of truth.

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
2. **Interfaces are a contract.** Shapes shared between components live in `docs/stage1/INTERFACES.md`. Build against them, never against another component's source. To change one, write the proposed change in your status file; don't edit it yourself.
3. **Stay in your directory.** Each work stream owns its directories (`TICKETS.md` says which). Don't edit others, so parallel branches merge cleanly.
4. **The blueprint and `.env` are the seams.** Read script bytes and shapes only from `blueprint/plutus.json`, which may be absent: degrade gracefully. Read connections from the root `.env`, and fall back gracefully when keys are blank. Never commit secrets.
5. **Done means `just check` is green**, in your component and at the root. Never weaken a lint rule, a threshold or a test to get there. The gate and the code rules: `docs/stage1/QUALITY.md`.
6. **Tests are part of the change, not a follow-up.** Each change ships in the same commit with the tests that cover it: a passing and a failing test for every rule, every state and edge case it adds or touches, and a regression test for every bug fix. If you find a gap in tests while working, close it in the same loop. Code without its tests is not done.
7. **Commit small**, Conventional Commits, with the ticket id in the body. After each ticket, append to `docs/stage1/status/<stream>.md`: id, done or blocked, the tail of `just check`, interface notes. Only the coordinator edits `TICKETS.md`.
8. **Don't wait, stub.** If you need another stream's work, code against its interface with a fixture or mock behind an injected dependency, and move on.

## Commands (root)

```bash
just doctor   # toolchain check; setup from a fresh clone: README.md, Run it locally
just build    # on-chain first, so the blueprint exists
just test     # all tests, including the devnet integration test
just check    # the quality gate: format, lint, types, tests, audit, secrets, semgrep
just hooks    # install the pre-commit hook
just demo     # devnet demo on http://localhost:5173 (stop: just demo-down; test: just e2e)
just -f <dir>/Justfile --list    # a component's own targets (dev, demo, ...)
```

Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it kills a running devnet. Use `just demo` / `just demo-down`.

## Cardano knowledge

Read `docs/stage1/CARDANO.md` first (one page of the facts this project depends on). Cardano tooling changes fast, so prefer the cardano-dev-skills references (`write-validator`, `review-contract`, `build-transaction`, `connect-wallet`, `query-chain`, `setup-devnet`) over memory. The local paths are in `docs/stage1/QUALITY.md`. MeshJS is pinned at 2.0.1: when the wallet and the contract code use one provider object, `submit()` clears the wallet's UTxO cache (`off-chain/Justfile`).
