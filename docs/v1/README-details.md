# YieldLoan: details

The reference behind the [README](../../README.md). The full specification is [`spec/v1.md`](../../spec/v1.md); every rule with its tests is in [`STATE_MACHINES.md`](STATE_MACHINES.md).

## Life of a position

Every arrow is a transaction; the contract refuses anything else.

```mermaid
stateDiagram-v2
  [*] --> Offer: Create (lender)
  Offer --> Active: Take (borrower, fresh price)
  Offer --> [*]: Close (lender cancels)
  Active --> Active: GiveNotice (Auto-renew) / SetPayouts (lender)
  Active --> Offer: Repay with Keep lending, before its date
  Active --> Ended: Repay, or ClaimDefault after due + grace
  Ended --> [*]: Close (lender takes what is left)
```

## Every flow and its test

Each flow has an end-to-end test on the local chain and a model-based test in the SDK.

| # | Flow | Who | What the contract checks | e2e |
|---|---|---|---|---|
| UC1 | Post an offer | Lender | terms inside the protocol settings; one position token and one lender token; staking set up in the same transaction | [uc1](../../demo/e2e/uc1-offer.spec.ts) |
| UC2 | Take an offer | Borrower | not expired; price fresh and in bounds; exact collateral, ceil(amount × ratio / price) with a floor; a borrower token for this cycle; optional vote | [uc2](../../demo/e2e/uc2-take.spec.ts) |
| UC3 | During the loan | Lender, borrower, anyone | rewards: the whole balance, at least 10% to the protocol, the rest to the lender; pool: lender; vote: borrower; payout addresses: lender, nothing else changes | [uc3](../../demo/e2e/uc3-during.spec.ts) |
| UC4 | Repay ("Pay back") | Borrower | inside the window; burns the borrower token; the amount back to the position (or a set payout address) for the lender; vote reset to abstain | [uc4](../../demo/e2e/uc4-repay.spec.ts) |
| UC5 | Repay ("Keep lending") | Borrower | before the date: a new offer holding the amount, expiring at the date | [uc5](../../demo/e2e/uc5-keep-lending.spec.ts) |
| UC6 | Auto-renew | Either side | notice once; the loan is due at the first term end at least the notice period away; no repayment or claim before | [uc6](../../demo/e2e/uc6-renewable.spec.ts) |
| UC7 | Default | Lender (or anyone, with a set payout address) | at or after due + grace; the ADA stays for the lender; nothing burned | [uc7](../../demo/e2e/uc7-default.spec.ts) |
| UC8 | Close | Lender | only from Offer or Ended; burns the tokens; last reward withdrawal (10% to the protocol); stake deposit back | [uc8](../../demo/e2e/uc8-close.spec.ts) |
| UC9 | Sell or transfer a side | Token holder | nothing: rights follow the token at once | [uc9](../../demo/e2e/uc9-transfer.spec.ts) |
| UC10 | Protocol operations | Admin (M-of-N) | price and settings changes; pause blocks only new offers and takes | SDK devnet tests |

Edge cases with their own tests (stale price, two borrowers racing, the last moment of the window, the first moment after grace, a notice 1 ms too late, tiny rewards, double withdrawals, a transfer mid-loan, an old borrower token on a later cycle, pause in every state) are in [`STATE_MACHINES.md`](STATE_MACHINES.md) section 6.

## What the contract enforces and what the app adds

| Rule | Contract | App only |
|---|---|---|
| Who may do what | ✓ by holding the token; one position per transaction | |
| Offer terms (amount, ratio, term) | ✓ inside the protocol settings | presets 250/300/400% and 30/90/180 days |
| Collateral at Take | ✓ exact formula; price fresh (15 min on devnet, 1 h on test networks) and in bounds | the quote shown before signing |
| Price value | only freshness and bounds | a backend job publishes the median of public sources |
| Repay window, grace, notice | ✓ copied into the loan at Take, so later settings changes cannot move them | countdowns |
| Stake pool, vote, withdrawals | ✓ pool = lender, vote = borrower, withdrawal = lender (or anyone, to a set payout address), at least 10% to the protocol | default vote: abstain |
| Payout addresses | ✓ each payment tagged with its position, so one output never pays two positions | a warning that they survive a sale |
| Risk label, "covered unless ADA falls X%", yield estimate | | ✓ from the [back-test](backtest/) |
| Pause | ✓ blocks only new offers and takes | a banner |
| Marketplace | | not built: transfer only |

## Repository layout

```
coredano/
├── on-chain/       # Aiken contracts: loan, stake, price, settings, admin
├── off-chain/      # SDK: transaction builders, deploy, faucet, price updater (MeshJS)
├── backend/        # indexer and REST API, price job (Hono, SQLite)
├── frontend/       # web app: Lend, Borrow, Portfolio, Position (React, Vite)
├── demo/           # local demo, seeding, end-to-end tests (DEMO.md)
├── devnet/         # Yaci DevKit test chain and integration test
├── blueprint/      # contract blueprint, written by the on-chain build
├── deployments/    # one file per network with the deployed addresses
├── spec/           # the protocol and product specification (v1.md first)
├── docs/v1/        # interfaces, rules and tests, back-test, status
└── AGENTS.md       # rules for coding agents (CLAUDE.md imports it)
```

## Libraries used and rejected

| Library | Used for, or why not |
|---|---|
| [ContractsLibrary](https://github.com/input-output-hk/contracts-library-aiken) v0.2.0 `settings` | **Used** twice: the protocol settings and the price record. Each change is proposed, then applied after a delay. |
| ContractsLibrary `smart_wallet` signature check | **Used** for the M-of-N admin. Its spending-limit withdrawal scripts are not needed. |
| ContractsLibrary zero-withdrawal credential | **Used** so the admin can approve changes without holding funds. |
| ContractsLibrary `authorization` | **Rejected**: every right follows a token, so there is nothing to authorise by key. |
| ContractsLibrary `vesting` | **Rejected**: a loan is repaid all at once; nothing vests. |
| ContractsLibrary `dao` | **Rejected**: changes go through the M-of-N admin and a delay; a token-vote DAO is out of scope. |
| ContractsLibrary `event_triggered` (CIP-113) | **Rejected**: position tokens must be plain NFTs that any wallet or marketplace can hold. |
| ContractsLibrary `upgradeability` | **Rejected**: positions hold users' money, and an upgrade path would be a trust assumption. We redeploy instead. |
| Pyth price feeds | **Not yet**: the path to mainnet. The price reader is one function, so it can be swapped. |
| [Aiken](https://aiken-lang.org) v1.1.24 | The contracts and their unit and property tests. |
| [MeshJS](https://meshjs.dev) 2.0.1 | Building transactions and connecting wallets, with two workarounds proven on the local chain. |
| [Yaci DevKit](https://devkit.yaci.xyz) | The local test chain, with 60-second epochs. |
| Hono, SQLite, React, Vite, Playwright, axe | Backend, frontend, end-to-end and accessibility tests. |

## Test commands

| Command | What it runs | When |
|---|---|---|
| `just check` | format, lint, types, unit and property tests, rule ids, architecture, costs, deployments, audit, secrets, semgrep (about a minute) | every change; CI on every push |
| `just deep` | contract mutation testing, 10,000-run fuzzing, 5,000 SDK-against-contract sequences, the formal model, SDK mutation testing | nightly in CI |
| `just test` | the contract and SDK tests, plus cardano-init's local-chain smoke test | before a release |
| `just verify` | the real app on a local chain, with a screenshot of every state | after a UI change |

## More ways to run it

> Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it kills a running devnet. `just doctor` reads the version safely.

**Tools** (macOS shown). `just doctor` lists anything missing or too old.

| Tool | Version | Install |
|---|---|---|
| Node.js + npm | 24+ | `brew install node` |
| just | 1.40+ | `brew install just` |
| Aiken | 1.1.24 | `brew install aiken-lang/tap/aiken` |
| Java (for Yaci) | 21 | `brew install openjdk@21` |
| Yaci DevKit | 0.12.0 | `npm install -g @bloxbean/yaci-devkit` |
| jq, gitleaks, semgrep, shellcheck | any recent | `brew install jq gitleaks semgrep shellcheck` |

A second copy can run next to a live demo, on its own ports and wallets, attached to the same devnet (it never starts or stops one):

```bash
just -f demo/Justfile side        # backend 5330, frontend 5331
just -f demo/Justfile e2e-side    # the end-to-end specs against it
just -f demo/Justfile side-down
```

`just verify` drives the real app once with the demo wallets (faucet, post with a payout address, borrow, claim a defaulted loan, a bad link, dark mode) and saves a screenshot per state to `demo/verify-artifacts/`. It needs a running stack: `VERIFY_URL` (default `http://localhost:5351`), e.g. `VERIFY_URL=http://localhost:5173 just verify`. It creates real devnet loans and is not part of `just check`.

To deploy your own copy (Preview or preprod):

```bash
just -f off-chain/Justfile keygen          # once; then fund the deployer and price signer with test ADA
just -f off-chain/Justfile deploy preview  # writes deployments/preview.json
(cd demo && npx tsx src/deployments.ts --write)   # refresh the README deployments table
```

Set `BLOCKFROST_PROJECT_ID` to a Blockfrost Preview project id in the root `.env` (created from [`.env.example`](../../.env.example), which already names Preview). The backend sends the key to Blockfrost; it never reaches the browser.

**Work on one part.** Each component has its own `AGENTS.md`. Read the root [`AGENTS.md`](../../AGENTS.md) first.

| Part | Fast loop |
|---|---|
| on-chain | `cd on-chain && aiken check` |
| off-chain SDK | `just -f off-chain/Justfile check` · `integration` (needs a devnet) |
| backend | `just -f backend/Justfile check` · `dev` |
| frontend | `just -f frontend/Justfile check` · `dev-mock` (no chain or backend needed) |
| demo | `just -f demo/Justfile check` · `plan` (what `up` would do, touches nothing) |

## Test funds

On every test network the app offers test money. On mainnet it offers none, and the backend refuses to run a faucet there.

| | Local devnet | Preview / preprod |
|---|---|---|
| tUSDC (for lenders) | 500 per claim | 500 per claim |
| tADA (for borrowers) | 1,000 per claim | a link to the official [Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet) |
| Limit | one claim per asset per address, and per IP, every minute | every 6 hours |

The backend holds one key, `FAUCET_MNEMONIC`, for a plain wallet that only sends; it never mints. `deploy` pre-funds it with 1,000,000 tUSDC. Claims are kept in SQLite, so a restart keeps the limits.

```bash
just -f off-chain/Justfile keygen          # writes FAUCET_MNEMONIC to off-chain/.env (gitignored) if missing
just -f off-chain/Justfile faucet-address  # the faucet wallet: send it tADA on preview/preprod
just -f off-chain/Justfile fund-faucet 1000000 0   # the deployer mints tUSDC (and sends tADA) to it
```

| Key (root `.env`; the mnemonic in `off-chain/.env`) | Default | Use |
|---|---|---|
| `FAUCET_MNEMONIC` | none | the faucet wallet; without it the faucet is off |
| `FAUCET_USDC_AMOUNT` | `500` | whole tUSDC per claim |
| `FAUCET_ADA_AMOUNT` | `1000` devnet, `0` elsewhere | whole tADA per claim; `0`: only the external faucet link |
| `FAUCET_COOLDOWN_SECONDS` | `60` devnet, `21600` elsewhere | one claim per asset per address in this window |
| `FAUCET_CLAIMS_PER_IP` | `1` | claims per asset per IP in the window |

API: `GET /api/faucet[?address=]` and `POST /api/faucet { address, asset: "usdc" | "ada" }` ([`INTERFACES.md`](INTERFACES.md) 4.2). The devnet test: `just -f backend/Justfile devnet-faucet`.

## Smaller edges

- **Small reward withdrawals.** The treasury output needs about 1 ADA, so withdrawing a small balance pays the treasury more than its 10%; withdraw at 10 ADA or more (spec 13.3). A lender who delegates to their own 100%-margin pool collects the yield as operator and the treasury gets nothing (spec 13.2).
- **After a default the old vote stays** until the lender side closes the position: nobody holds a current borrower token (spec 12.8).
- **Custom payout addresses survive a transfer.** A new token holder must change them; the app warns on every card.
