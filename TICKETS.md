# Stage 1 tickets

The board for the stage-1 demo. Plan: `docs/stage1/PLAN.md`. Shared shapes: `docs/stage1/INTERFACES.md`. Done means `just check` is green: `docs/stage1/QUALITY.md`.

- **How it is kept:** agents never edit this file. Each one appends to `docs/stage1/status/<track>.md` on its own branch, and the coordinator rolls those entries up here. Agents never write to the same file, so merges don't conflict.
- **Status values:** todo · doing · review · done · blocked (with the reason).

## Track A: on-chain (`s1/onchain`, owns `on-chain/`, `blueprint/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| A0 | `lender_stake: Credential` in `LoanTerms` | blueprint has `Credential` | done (base) |
| A1 | Mint handler: `MintPosition` (one token, the seed is spent, name = `position_name(seed)`, goes to the script with an `Offer` datum) and `BurnPosition` (quantities negative only) | passing and failing tests for each rule | todo |
| A2 | Create-offer rules: Settings read by NFT, not paused, principal asset and amounts, duration bounds, the reserve, `lender_stake` any credential | tests | todo |
| A3 | Cancel: the lender signs (key) or the lender address's script runs (script); the NFT is burned | tests | todo |
| A4 | Accept: the collateral goes to an address whose payment is the script and whose stake is `Inline(lender_stake)`; `Active` datum with terms equal to the offer's; times from the validity range; fee ≤ `max_fee`, paid to the treasury (0 allowed); the principal goes to the borrower | tests, including stake-credential hijack attempts | todo |
| A5 | Repay inside the window: the lender gets `repay_amount` plus the reserve, with the payout tag; the borrower gets the collateral; the NFT is burned | tests, including double satisfaction with two loans in one transaction | todo |
| A6 | ClaimDefault after `default_from`: the collateral and reserve go to the lender, with the payout tag; the NFT is burned | tests | todo |
| A7 | Property tests for the invariants in the spec; execution-unit report; remove the gift-card example | `aiken check -D` green; units in the status file | todo |
| A8 | Self security review against the review-contract checklist | findings fixed or documented | todo |

## Track B: SDK and deploy (`s1/sdk`, owns `off-chain/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| B1 | Lint and type setup (ESLint, Prettier, strict tsconfig, a `check` target); remove the gift-card example | `just check` green | todo |
| B2 | Data codecs: `encodeLoanTerms`, `decodePosition`, `positionName` (matches the Aiken test vectors), `protocolFee`, `termsForLoanSize` | unit tests, including round trips | todo |
| B3 | Transaction builders: create, cancel, accept, repay, claim default (reference script, Settings reference input, validity ranges, payout tag) | unit tests on the built transaction bodies | todo |
| B4 | `deploy(network)`: the Settings NFT and UTxO through ContractsLibrary, the tUSDC policy, the reference script; writes `deployments/<network>.json`; `keygen` | runs on the devnet | todo |
| B5 | `faucet()` and devnet integration tests: full lifecycles (create → accept → repay, and create → accept → claim) | integration tests green on Yaci | todo |

## Track C: backend (`s1/backend`, owns `backend/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| C1 | Scaffold: Hono and TypeScript, zod, a pino logger, config from `.env`, a `check` target | `just check` green | todo |
| C2 | Indexer: polls the script address once per block, decodes through an injected `decodePosition`, keeps positions and events in SQLite, handles rollbacks by rescanning | tests with fixture UTxOs | todo |
| C3 | REST API from INTERFACES.md section 4 | contract tests for every route; offers under 50 ms with 1,000 rows | todo |
| C4 | Market data: ADA price (CoinGecko, cached on disk), staking yield per epoch, rewards per stake credential | tests with recorded responses | todo |
| C5 | Faucet and submit relay: injected SDK functions, rate limits | tests | todo |

## Track D: frontend (`s1/frontend`, owns `frontend/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| D1 | Scaffold: Vite, React, TypeScript, router, ESLint with a11y, a `check` target; the design tokens from the canvas | `just check` green | todo |
| D2 | API client and mocks (MSW) for INTERFACES.md section 4 | tests | todo |
| D3 | Wallet layer: CIP-30 (Eternl, Lace, Vespr) plus devnet demo wallets, behind one `WalletAdapter` interface; transaction builders injected | tests | todo |
| D4 | Screens: How it works, Borrow, My loans, Lend, Market, Crash test (Earn as "coming soon") | each renders against the mocks; a11y lint clean | todo |
| D5 | Signing flow: review the transaction, sign, submit, a pending toast, refresh | tests | todo |

## Track E: integration and demo (`s1/demo`, worktree `../coredano-demo`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| E1 | Merge A to D, wire the real SDK into the backend and frontend, resolve interface notes | `just check` green at the root | todo |
| E2 | `just demo`: Yaci devnet with short epochs, deploy, fund the demo wallets, seed real offers, start the backend and frontend | one command, then the app opens | todo |
| E3 | End-to-end test (Playwright): borrow, repay, and the claim-default path, plus rewards reaching the lender's stake credential | green | todo |
| E4 | `DEMO.md` runbook, and preprod switch-over steps (needs the Demeter keys) | written | todo |

## Track F: review

| Id | Ticket | Done when | Status |
|---|---|---|---|
| F1 | Independent contract security review (review-contract, the 33-item checklist), against the spec | report in `docs/stage1/status/review.md` | todo |
| F2 | Code review of the SDK, backend and frontend (correctness, security, readability) | report | todo |
| F3 | Fix critical and high findings; rerun `just check` and the end-to-end test | green | todo |

## Stage 2 (not started)

- R1: reward router (`spec/reward-router.md`). This is the first stretch goal if A to E finish early.
- P1: preprod deployment with the Demeter providers.
- Earn pool (`spec/ylpool.md`), the zap order, stake pool operator offers, reminders, mainnet USDCx.
