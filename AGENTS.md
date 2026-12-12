# AGENTS.md: coredano (YieldLoan)

YieldLoan is a peer-to-peer loan on Cardano: borrow a stablecoin against ADA, and the lender's interest is the collateral's staking rewards. There is no cash interest and no liquidation; a protocol-published price is read only when an offer is taken. Each side of a loan is a token. The source of truth is `spec/v1.md` (protocol reference: `spec/yieldloan.md`).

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
2. **Interfaces are a contract.** Shapes shared between components live in `docs/v1/INTERFACES.md`; every rule, never-possible item and edge case, with the test file that covers it, is in `docs/v1/STATE_MACHINES.md`. Build against them, never against another component's source. To change one, write the proposed change under "Interface requests" in your status file (`docs/v1/status/<stream>.md`); don't edit it yourself.
3. **Stay in your directory.** Each work stream owns its directories (`docs/v1/INTERFACES.md` section 0 says which). Don't edit others, so parallel branches merge cleanly.
4. **The blueprint and `.env` are the seams.** Read script bytes and shapes only from `blueprint/plutus.json`, which may be absent: degrade gracefully. Read connections from the root `.env`, and fall back gracefully when keys are blank. Never commit secrets.
5. **Done means `just check` is green**, in your component and at the root. Never weaken a lint rule, a threshold or a test to get there. The gate and the code rules: `docs/stage1/QUALITY.md`.
6. **Tests are part of the change, not a follow-up.** Each change ships in the same commit with the tests that cover it: a passing and a failing test for every rule, every state and edge case it adds or touches, and a regression test for every bug fix. If you find a gap in tests while working, close it in the same loop. Code without its tests is not done.
7. **Commit small**, Conventional Commits, with the rule ids (`SM-*`, `NP-*`, `EC-*`, `UC*` from `docs/v1/STATE_MACHINES.md`) in the body, and name each test after the id it covers. After each piece of work, append to `docs/v1/status/<stream>.md`: what is done or blocked, the tail of `just check`, interface requests. The v1 build plan is `spec/v1.md` section 11 (`TICKETS.md` is the archived stage 1 board).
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

Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it kills a running devnet. Use `just demo` / `just demo-down`. While a demo is running, use its devnet only through its APIs with your own wallets, and bind only the ports `docs/v1/INTERFACES.md` section 8 gives your stream.

## Cardano knowledge

Read `docs/stage1/CARDANO.md` first (one page of the facts this project depends on). Cardano tooling changes fast, so prefer the cardano-dev-skills references (`write-validator`, `review-contract`, `build-transaction`, `connect-wallet`, `query-chain`, `setup-devnet`) over memory. The local paths are in `docs/stage1/QUALITY.md`. MeshJS is pinned at 2.0.1: when the wallet and the contract code use one provider object, `submit()` clears the wallet's UTxO cache (`off-chain/Justfile`).
