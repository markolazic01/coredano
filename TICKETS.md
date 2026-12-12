> **Archived.** This is the stage 1 board. The v1 plan is `spec/v1.md` section 11; shapes and ownership: `docs/v1/INTERFACES.md`; status: `docs/v1/status/`.

# Stage 1 tickets

The board for the stage-1 demo. Plan: `docs/stage1/PLAN.md`. Shared shapes: `docs/stage1/INTERFACES.md`. Done means `just check` is green: `docs/stage1/QUALITY.md`.

- **How it is kept:** agents never edit this file. Each one appends to `docs/stage1/status/<track>.md` on its own branch, and the coordinator rolls those entries up here. Agents never write to the same file, so merges don't conflict.
- **Status values:** todo · doing · review · done · blocked (with the reason).

## Track A: on-chain (`s1/onchain`, owns `on-chain/`, `blueprint/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| A0 | `lender_stake: Credential` in `LoanTerms` | blueprint has `Credential` | done (base) |
| A1 | Mint handler: `MintPosition` (one token, the seed is spent, name = `position_name(seed)`, goes to the script with an `Offer` datum) and `BurnPosition` (quantities negative only) | passing and failing tests for each rule | done |
| A2 | Create-offer rules: Settings read by NFT, not paused, principal asset and amounts, duration bounds, the reserve, `lender_stake` any credential | tests | done |
| A3 | Cancel: the lender signs (key) or the lender address's script runs (script); the NFT is burned | tests | done |
| A4 | Accept: the collateral goes to an address whose payment is the script and whose stake is `Inline(lender_stake)`; `Active` datum with terms equal to the offer's; times from the validity range; fee ≤ `max_fee`, paid to the treasury (0 allowed); the principal goes to the borrower | tests, including stake-credential hijack attempts | done |
| A5 | Repay inside the window: the lender gets `repay_amount` plus the reserve, with the payout tag; the borrower gets the collateral; the NFT is burned | tests, including double satisfaction with two loans in one transaction | done |
| A6 | ClaimDefault after `default_from`: the collateral and reserve go to the lender, with the payout tag; the NFT is burned | tests | done |
| A7 | Property tests for the invariants in the spec; execution-unit report; remove the gift-card example | `aiken check -D` green; units in the status file | done |
| A8 | Self security review against the review-contract checklist | findings fixed or documented | done |

## Track B: SDK and deploy (`s1/sdk`, owns `off-chain/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| B1 | Lint and type setup (ESLint, Prettier, strict tsconfig, a `check` target); remove the gift-card example | `just check` green | done |
| B2 | Data codecs: `encodeLoanTerms`, `decodePosition`, `positionName` (matches the Aiken test vectors), `protocolFee`, `termsForLoanSize` | unit tests, including round trips | done |
| B3 | Transaction builders: create, cancel, accept, repay, claim default (reference script, Settings reference input, validity ranges, payout tag) | unit tests on the built transaction bodies | done |
| B4 | `deploy(network)`: the Settings NFT and UTxO through ContractsLibrary, the tUSDC policy, the reference script; writes `deployments/<network>.json`; `keygen` | runs on the devnet | done |
| B5 | `faucet()` and devnet integration tests: full lifecycles (create → accept → repay, and create → accept → claim) | integration tests green on Yaci | done |

## Track C: backend (`s1/backend`, owns `backend/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| C1 | Scaffold: Hono and TypeScript, zod, a pino logger, config from `.env`, a `check` target | `just check` green | done |
| C2 | Indexer: polls the script address once per block, decodes through an injected `decodePosition`, keeps positions and events in SQLite, handles rollbacks by rescanning | tests with fixture UTxOs | done |
| C3 | REST API from INTERFACES.md section 4 | contract tests for every route; offers under 50 ms with 1,000 rows | done |
| C4 | Market data: ADA price (CoinGecko, cached on disk), staking yield per epoch, rewards per stake credential | tests with recorded responses | done |
| C5 | Faucet and submit relay: injected SDK functions, rate limits | tests | done |

## Track D: frontend (`s1/frontend`, owns `frontend/`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| D1 | Scaffold: Vite, React, TypeScript, router, ESLint with a11y, a `check` target; the design tokens from the canvas | `just check` green | done |
| D2 | API client and mocks (MSW) for INTERFACES.md section 4 | tests | done |
| D3 | Wallet layer: CIP-30 (Eternl, Lace, Vespr) plus devnet demo wallets, behind one `WalletAdapter` interface; transaction builders injected | tests | done |
| D4 | Screens: How it works, Borrow, My loans, Lend, Market, Crash test (Earn as "coming soon") | each renders against the mocks; a11y lint clean | done |
| D5 | Signing flow: review the transaction, sign, submit, a pending toast, refresh | tests | done |

## Track E: integration and demo (`s1/demo`, worktree `../coredano-demo`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| E1 | Merge A to D, wire the real SDK into the backend and frontend, resolve interface notes | `just check` green at the root | done |
| E2 | `just demo`: Yaci devnet with short epochs, deploy, fund the demo wallets, seed real offers, start the backend and frontend | one command, then the app opens | done |
| E3 | End-to-end test (Playwright): borrow, repay, and the claim-default path, plus rewards reaching the lender's stake credential | green | done |
| E4 | `DEMO.md` runbook, and preprod switch-over steps (needs the Demeter keys) | written | done |

## Track F: review

| Id | Ticket | Done when | Status |
|---|---|---|---|
| F1 | Independent contract security review (review-contract, the 33-item checklist), against the spec | report in `docs/stage1/status/review.md` | done |
| F2 | Code review of the SDK, backend and frontend (correctness, security, readability) | report | done |
| F3 | Fix critical and high findings; rerun `just check` and the end-to-end test | green | done (8 fixed; L1 applied by the coordinator; L3 needs a datum change, open for Marko) |

## Track G: state machines and v2 UX (`s1/v2`, worktrees `states-*`)

| Id | Ticket | Done when | Status |
|---|---|---|---|
| G1 | Map the app as state machines; no undefined or dangling states (62 gaps found) | `docs/stage1/STATE_MACHINES.md`, each gap fixed or explained in `status/review.md` | doing |
| G2 | Frontend rebuilt to the signed-off v2 design: 3 pages (Borrow, Lend, Portfolio), offer book with fillable/unfillable rows, reasons and the "Only offers I can fill" filter, terms 1/3/6/12 months + custom, brand, motion | matches the mockups; spec checklist ticked; tests per state | doing |
| G3 | Backend and chain gaps (health with indexer state, offer status, timeouts, price staleness, live Settings) | tests per fix | doing |
| G4 | Design QA: screenshots compared with the mockups, polish, v2 screenshots committed | screenshots in `frontend/docs/screenshots/v2/` | todo |
| G5 | Merge on `s1/v2`, root `just check`, `just e2e`, fresh `just demo` | all green | todo |
| G6 | Fold `s1/v2` into PRs #2-#5 (restacked as a chain), demo leftovers as #6; short what/why/how/test descriptions, v2 screenshots on #5 | pushed; every PR mergeable | todo |

## Owner requests (checklist; nothing here may be dropped)

| Request | Where | Status |
|---|---|---|
| Reduced scope: core + script stake credential + payout tag; router after core; pool is roadmap | PLAN.md, track A | done |
| Coordinator, tickets, parallel worktrees, a demo worktree to run locally | this file, `../coredano-demo` | done |
| Linters and deterministic checks in the agent loop, light and streamlined | `just check`, hooks, QUALITY.md | done |
| Tests are part of every change (UI, property, unit, contract coverage) | AGENTS.md rule 6 | done |
| Minimal AGENTS.md context with enough Cardano knowledge | AGENTS.md, CARDANO.md | done |
| Commits small and well organised; agents don't block each other | AGENTS.md rules 7-8 | done |
| State machines: no undefined or dangling states | G1, G3 | doing |
| Committee for product decisions | 11 decisions in the state review | done |
| Borrow for longer (up to 12 months) | G2, Settings 1f6ef31 | doing |
| See all offers, which I can fill, and filter out unfillable ones | G2 | doing |
| Fewer pages; simple, clear, powerful UX; brand, friendly, 2026 colours, sleek motion, no AI slop | G2, G4 (design signed off) | doing |
| Real wallets on preprod | needs a Blockfrost/Demeter preprod key in `.env` and tADA for the deploy wallet | blocked on keys |
| PRs per part, stacked, clear and short (what/why/how/test), screenshots on UI PRs | PRs #1-#5, G6 | doing |
| Setup instructions so Marko's agent can run everything locally | README "Run it locally", `just doctor` | done |
| Don't disturb running work | workflow rules | ongoing |
| Reset the local demo | fresh `just demo` | done |
| Open for Marko: `fee.ak`/`schedule.ak` vs `settings.ak`/`time.ak`; snapshot grace into the Offer datum (L3); headline | PR #2 | open |

## Stage 2 (not started)

- R1: reward router (`spec/reward-router.md`). This is the first stretch goal if A to E finish early.
- P1: preprod deployment with the Demeter providers.
- Earn pool (`spec/ylpool.md`), the zap order, stake pool operator offers, reminders, mainnet USDCx.
