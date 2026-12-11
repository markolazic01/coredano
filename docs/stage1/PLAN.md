# Stage 1 plan: a working YieldLoan demo

Submission deadline: 13 Dec 2026, 18:00 UTC. Pitch: 15 Dec.

## Decisions

| Topic | Decision | Who |
|---|---|---|
| Scope | P2P core, script stake credential, payout tag. Reward router only after the core passes. Pool stays on the roadmap. | Marko, Cristian |
| Who writes the validator | Agents write it on a branch; Marko reviews it before merge. | Cristian |
| Protocol fee | Built, but set to 0 in Settings (`fee_fixed_ppm = 0`, `fee_per_year_ppm = 0`). | Cristian |
| Default loan size | 40% of the collateral's value. The UI offers 30%, 40% and 50%. | Cristian |
| Tickets | `TICKETS.md` at the repo root. | Cristian |
| Headline | Still open. The working one is "Borrow dollars against ADA. No liquidation." | Open |

## Stage 1 scope (this version)

What a judge sees: one person borrows test dollars against ADA, another lends them. The lender's stake key earns the collateral's staking rewards. The borrower repays and gets the ADA back, or misses the window and the lender claims it. Everything happens on a real chain, with real transactions and no mocked numbers.

**On-chain (Aiken)**
- `LoanTerms.lender_stake: Credential` (key or script) replaces `lender_stake_key`.
- The mint and spend handlers as `spec/yieldloan.md` describes them: create, cancel, accept, repay, claim default, burn.
- Payout tag: every Repay or ClaimDefault payout to the lender carries an inline datum, the position's asset name.
- Unit tests and property tests for every rule and invariant in the spec, plus a security review against the eUTxO vulnerability checklist.

**Off-chain SDK (MeshJS, `off-chain/`)**
- One transaction builder per action, which returns an unsigned transaction for a CIP-30 wallet or a Mesh wallet to sign.
- Deploy scripts:
  - the Settings UTxO, through ContractsLibrary;
  - a test stablecoin (`tUSDC`, our own minting policy, clearly named as a test token);
  - a reference-script UTxO.
- Datum encode and decode, the position name, and the fee formula, all shared with the backend and frontend.

**Backend (`backend/`)**
- An indexer for the YieldLoan script: open offers, active and closed loans, and an event history kept in SQLite.
- REST API:
  - offers, loans by address, a position, market stats;
  - ADA price history from CoinGecko;
  - staking yield per epoch from the chain;
  - a faucet that sends tUSDC, plus tADA on the devnet.
- A seed script that creates real offers from three lender wallets.

**Frontend (`frontend/`)**
- The screens from the design canvas: How it works, Borrow, My loans, Lend, Market and Crash test.
  - Earn is shown as "coming soon".
  - The router appears only as the disabled "Send rewards to" option.
- Wallets:
  - CIP-30 (Eternl, Lace, Vespr) on preprod;
  - a "demo wallet" picker on the devnet: three funded accounts held in the browser, devnet only.

**Demo environment**
- `just demo` in the `coredano-demo` worktree:
  - starts the Yaci devnet with short epochs;
  - deploys the contracts and Settings;
  - seeds the offers;
  - starts the backend and frontend.
- The devnet Settings allow minute-long loans, so repay and default can be shown live.
- Preprod comes as soon as the Demeter keys arrive: same commands, `CARDANO_NETWORK=preprod`.

## Stage 2 (next version)

- **Reward router:** a stake script that forwards a lender's rewards to a fixed address (`spec/reward-router.md`). This is the first stretch goal if the core passes early.
- **Preprod hardening:** Demeter providers (Blockfrost-compatible API, Kupo, UTxO RPC), and the indexer following the chain tip in real time.
- **Earn pool** (`spec/ylpool.md`), the zap order that compounds router rewards into the pool, and offers from stake pool operators.
- Reminders before the repayment window, and mainnet USDCx.

## Where the demo runs

1. **Local Yaci devnet (development and the fallback demo).**
   - Real Cardano node and ledger rules, blocks in about one second, wallets funded automatically.
   - No keys needed.
   - Short epochs, so the staking rewards visibly reach the lender during the demo.
2. **Cardano preprod (the public demo).**
   - A real public testnet that judges can open with their own wallets, with links to an explorer.
   - Needs Demeter keys, and tADA for the deployer from the preprod faucet.
   - We lend `tUSDC`, our own test token, because Circle's USDCx is a mainnet asset.

## How the work is split

Four builders run in parallel, each in its own git worktree and branch. Integration and review run after them.

| Track | Branch | Owns | Depends on |
|---|---|---|---|
| A. On-chain | `s1/onchain` | `on-chain/`, `blueprint/` | — |
| B. SDK and deploy | `s1/sdk` | `off-chain/` | the datum shapes in INTERFACES.md; the real blueprint at integration |
| C. Backend | `s1/backend` | `backend/` | INTERFACES.md; the SDK's decode at integration |
| D. Frontend | `s1/frontend` | `frontend/` | INTERFACES.md (API mocked until integration) |
| E. Integration | `s1/demo` (worktree `../coredano-demo`) | root Justfile, `demo/`, end-to-end tests | A to D merged |
| F. Review | — | security review of `on-chain/`, code review of everything | A to D merged |

The shared contract between tracks is `docs/stage1/INTERFACES.md`. The quality gate is `docs/stage1/QUALITY.md`. A track that needs to change an interface records it in its status file and does not edit another track's directory.
