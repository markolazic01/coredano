# YieldLoan

**Lend stablecoins, get paid in ADA. Borrow stablecoins against your ADA with no interest and no liquidation: your ADA's staking rewards pay the lender, and your ADA keeps your vote.**

https://github.com/user-attachments/assets/01fe9ead-315c-4cd6-9809-f27d28cdb94e

*The 90-second film. If it doesn't play here, [watch it on our site](https://coredano.onrender.com/media/YieldLoan-Share.mp4).*

**Try it:** <https://coredano.onrender.com/app/> on Cardano Preview (a free host: the first load can take a minute). Use a wallet set to Preview; the app's faucet gives test tADA and tUSDC. **Pitch:** [YieldLoan-Cardano-DevX-Hackathon-2026-Pitch.pdf](YieldLoan-Cardano-DevX-Hackathon-2026-Pitch.pdf).

1. A lender posts an offer: an amount of stablecoin, a collateral ratio, a term, and what happens at the end.
2. A borrower takes it: locks ADA worth `ratio × amount` at the published price and gets the stablecoin.
3. While the loan runs, the locked ADA earns staking rewards: 90% to the lender side, 10% to the protocol.
4. At the end the borrower repays the same amount and takes the ADA back, or after a grace period the lender takes the ADA.
5. Each side of a loan is a token in a wallet. Whoever holds the token holds that side, and can sell it.

No interest in cash. No liquidation. The borrower's ADA keeps the borrower's vote.

Built by team Coredano for the Cardano DevX Hackathon (10 to 13 December 2026). The source of truth is [`spec/v1.md`](spec/v1.md); shapes are in [`docs/v1/INTERFACES.md`](docs/v1/INTERFACES.md), every rule with its tests in [`docs/v1/STATE_MACHINES.md`](docs/v1/STATE_MACHINES.md).

Contents: [For the judges](#for-the-judges) · [How it works](#how-it-works) · [Flows](#the-flows-one-by-one) · [On-chain or app](#what-the-chain-enforces-and-what-the-app-adds) · [Libraries](#libraries-used-and-rejected) · [Deployments](#deployments) · [Limitations](#honest-limitations) · [Run it](#run-it-locally) · [Testing](#how-it-is-tested) · [Layout](#repository-layout)

## For the judges

| Criterion | Where to look |
|---|---|
| Technical execution | Aiken validators (Plutus V3) in [`on-chain/`](on-chain/), a TypeScript SDK in [`off-chain/`](off-chain/), an indexer and API in [`backend/`](backend/), the web app in [`frontend/`](frontend/). One quality gate, `just check`, runs in about a minute and in CI on every push. |
| Innovation | Staking rewards replace cash interest, so a loan has no interest rate and no liquidation, and the borrower keeps their governance vote. Both sides of every loan are tokens that can be sold. |
| Completion | Every flow works end to end on Preview and on a local devnet: lend, borrow, repay, claim, renew, give notice, withdraw rewards, change payouts, close. See [The flows, one by one](#the-flows-one-by-one). |
| Security | [How it is tested](#how-it-is-tested): attack tests, mutation testing of the validators, a check of the SDK against the compiled scripts, and a formal model of the protocol. [Honest limitations](#honest-limitations) says what is not covered yet. |
| Tools | The first commit (`b582e8d`) is the cardano-init scaffold, and `just build`, `just test` and the devnet come from it. ContractsLibrary provides Settings, the price record, the M-of-N admin and the zero-withdrawal credential; [Libraries used and rejected](#libraries-used-and-rejected) says which modules we used and why we left the others out. |

## How it works

Every offer is one UTxO at the loan script (a **position**) carrying a **state token**. The lender holds the **lender token**; whoever takes the offer gets a **borrower token**. While a loan is active, the collateral sits at an address whose staking part is a **stake script made for that position**, so the rewards are split by rules, not by trust.

```mermaid
flowchart LR
  L([Lender side<br/>holds the lender token])
  B([Borrower side<br/>holds the borrower token])
  P[(Position UTxO<br/>loan script + state token)]
  S{{Stake script<br/>of this position}}
  T[(Treasury)]
  Pr[(Price record<br/>published by the protocol)]
  L -- "Create: stablecoin in" --> P
  B -- "Take: ADA in, stablecoin out" --> P
  Pr -. "read once, at Take" .-> P
  P -- "collateral staked to" --> S
  S -- "90% of rewards" --> L
  S -- "10% of rewards" --> T
  L -- "picks the stake pool" --> S
  B -- "picks the DRep (vote)" --> S
  B -- "Repay: stablecoin in, ADA back" --> P
  P -- "Default: ADA to the lender side" --> L
```

One position moves through these states (spec 4.1). Every arrow is a transaction; the chain refuses anything else.

```mermaid
stateDiagram-v2
  [*] --> Offer: Create (lender; mint state + lender token, register the stake script)
  Offer --> Active: Take (borrower; price fresh; mint borrower token for this cycle)
  Offer --> [*]: Close (lender cancels; burn tokens, deregister)
  Active --> Active: GiveNotice (Renewable only) / SetPayouts (lender)
  Active --> Offer: Repay, "Keep lending" before its date (cycle + 1)
  Active --> Ended: Repay / ClaimDefault after due + grace
  Ended --> [*]: Close (lender takes what is left)
```

Time inside a loan. Repayment is only possible in the window; the lender can claim from the end of grace. The two never overlap and leave no gap.

```
 opened ────────────── term ────────────── due ──── grace ────►
                        [ repay window      )[ grace     )
                        ▲ borrower repays here           ▲ lender may claim from here
 Renewable: renews every term with no transaction; after a notice it behaves like the above.
```

| | Mainnet-like (preview, preprod) | Devnet demo |
|---|---|---|
| Term presets | 30, 90, 180 days | 30, 90, 180 minutes (1 day = 1 minute) |
| Repay window, grace, notice | 7 days, 3 days, 14 days | 1 min, 1 min, 2 min |
| Epoch (rewards cadence) | 1 or 5 days | 60 s; first rewards about 4 min after Take |

### At the end of the term

| Option (Lend screen) | On-chain `end` | What happens |
|---|---|---|
| Pay back | `PayBack` | Repaid in the window, or the lender claims the ADA after grace. |
| Keep lending (until a date) | `KeepLending { until }` | Repaid before the date: the same position is an offer again (cycle + 1), priced at the next borrower's moment. After the date: as Pay back. |
| Auto-renew | `Renewable` | No deadline and no repayment until either side gives notice; then due is the first period end at least the notice period away. |

## The flows, one by one

Each flow is an end-to-end test on the devnet (`demo/e2e/ucN-*.spec.ts`) and a model-based test in the SDK. `L` = lender side, `B` = borrower side, `K` = anyone.

| # | Flow | Who | What the chain checks | e2e |
|---|---|---|---|---|
| UC1 | Post an offer | L | terms inside Settings; one state and one lender token, named from the spent seed; the stake script registered and delegated in the same transaction | [uc1](demo/e2e/uc1-offer.spec.ts) |
| UC2 | Take an offer | B | before expiry; price fresh and in bounds; collateral = max(floor, ceil(principal × ratio / price)); borrower token for this cycle; collateral staked to this position's script; optional vote | [uc2](demo/e2e/uc2-take.spec.ts) |
| UC3 | During the loan | L, B, K | withdraw: the whole balance, ≥ 10% to the treasury, the rest to the lender side (or to `rewards_to`, by anyone); pool: lender token; vote: current borrower token; payouts: lender token, nothing else changes | [uc3](demo/e2e/uc3-during.spec.ts) |
| UC4 | Repay ("Pay back") | B | inside the window; burns this cycle's borrower token; principal back to the position or tagged to `proceeds_to`; vote reset to abstain | [uc4](demo/e2e/uc4-repay.spec.ts) |
| UC5 | Repay ("Keep lending") | B | before the date: a new offer, cycle + 1, expiring at the date, holding the principal | [uc5](demo/e2e/uc5-keep-lending.spec.ts) |
| UC6 | Renewable | L or B | notice once; due = first period end ≥ notice + notice period; no repayment or claim before | [uc6](demo/e2e/uc6-renewable.spec.ts) |
| UC7 | Default | L (or K with `proceeds_to`) | at or after due + grace; collateral kept at the position or tagged to `proceeds_to`; nothing burned | [uc7](demo/e2e/uc7-default.spec.ts) |
| UC8 | Close | L | from Offer or Ended only; burns state and lender token; withdraws the rest of the rewards (10% to the treasury) and deregisters the stake script | [uc8](demo/e2e/uc8-close.spec.ts) |
| UC9 | Sell or transfer a side | token holder | none needed: rights follow the token at once; the old holder has none | [uc9](demo/e2e/uc9-transfer.spec.ts) |
| UC10 | Protocol operations | admin (M-of-N) | price propose and apply; Settings changes; pause blocks only Create and Take | SDK devnet tests |

Edge cases with their own tests (stale price, two borrowers racing, last slot of the window, first slot after grace, notice 1 ms too late, Keep lending ending inside the window, tiny rewards, double withdrawals, transfer mid-loan, an old borrower token on a later cycle, pause in every state): [`docs/v1/STATE_MACHINES.md`](docs/v1/STATE_MACHINES.md) section 6.

A full loan, transaction by transaction:

```mermaid
sequenceDiagram
  autonumber
  actor L as Lender side
  actor B as Borrower side
  participant P as Position (loan script)
  participant S as Stake script (this position)
  participant T as Treasury
  L->>P: Create: stablecoin in, mint state + lender token
  L->>S: register + delegate to a pool (same tx)
  B->>P: Take: ADA in, stablecoin out, mint borrower token
  B->>S: vote delegation (optional, same tx)
  Note over S: rewards from about the 4th epoch
  L->>S: Withdraw rewards
  S->>T: 10% (tagged)
  B->>P: Repay in the window: stablecoin in, ADA out, burn borrower token
  B->>S: vote back to abstain (same tx)
  L->>P: Close: burn tokens, take the stablecoin
  L->>S: last withdrawal + deregister (deposit back)
```

## What the chain enforces and what the app adds

| Rule | On-chain | App only |
|---|---|---|
| Who may do what (lender, borrower, anyone) | ✓ by token presence; one position per transaction | |
| Offer terms inside Settings (amount, ratio, term) | ✓ at Create | presets 250/300/400% and 30/90/180 days |
| Collateral amount at Take, from the price record | ✓ exact formula, price fresh (≤ 15 min devnet, 1 h testnets) and inside bounds | the quote shown before signing |
| Price value | only freshness and bounds | published by a backend job (median of public sources), signed by the price record's own admin key (not the protocol admin) |
| Repay window, grace, notice of a running loan | ✓ copied into the loan at Take, so Settings cannot move them | countdowns, "repayment opens on" |
| Stake pool, vote, withdrawals, deregistration | ✓ stake script: pool and deregistration = lender, vote = borrower, withdrawal = lender (or anyone with `rewards_to`), 10% to the treasury | default vote: abstain |
| Payouts to `rewards_to` / `proceeds_to` | ✓ tagged with the position id, so one output never pays two positions | warning that they survive a transfer |
| Treasury share | ✓ at least ceil(10%) | pays at least 1 ADA (min-ADA); the lender side covers the gap |
| Risk label, "covered unless ADA falls X%", yield estimate | | ✓ from the back-test in [`docs/v1/backtest/`](docs/v1/backtest/) |
| Offer expiry margin, validity ranges | `upper ≤ expires_at`, range ≤ max validity | SDK refuses an expiry under a minute away |
| Pause | ✓ blocks only Create and Take | banner |
| Marketplace for positions | | not built: Transfer only (roadmap) |

## Libraries used and rejected

| Library, module | Used for | Why |
|---|---|---|
| [ContractsLibrary](https://github.com/input-output-hk/contracts-library-aiken) v0.2.0 `settings/*` | Protocol Settings and the price record (`validators/settings.ak`, `validators/price.ak`) | One NFT-guarded UTxO with a propose-then-apply delay, read as a reference input. Two instances, one per datum type. |
| ContractsLibrary `smart_wallet/checks.members_signed` | The M-of-N admin (`validators/admin.ak`) | Exactly the threshold check we need. |
| ContractsLibrary `withdraw_zero` (zero-withdrawal credential) | The admin credential used by Settings and the price record | One script authorises propose/apply without holding funds. |
| ContractsLibrary `authorization` | **Rejected** for v1 | Stage 1 let a lender be a key or a script. In v1 every right follows a token, so there is nothing to authorise by credential. |
| ContractsLibrary `vesting/linear` | **Rejected** | A loan is repaid all at once inside a window; nothing vests. |
| ContractsLibrary `dao/*` | **Rejected** | Protocol changes go through the M-of-N admin and the Settings apply delay (one day on preview and preprod; none on the devnet, so tests run in minutes); a token-vote DAO is out of scope. |
| ContractsLibrary `event_triggered/*` (CIP-113) | **Rejected** | Position tokens must be plain NFTs any wallet or marketplace can hold and move. |
| ContractsLibrary `upgradeability/*` | **Rejected** | Positions hold users' funds; an upgrade path would be a trust assumption. v1 redeploys instead. |
| ContractsLibrary `smart_wallet` withdrawal scripts | **Rejected** | Spending limits for a wallet; our admin only needs signatures. |
| Pyth price feeds | **Not yet** (spec 9) | Mainnet path. The price reader is one function, so it can be swapped. |
| [Aiken](https://aiken-lang.org) v1.1.24, stdlib v4, fuzz v3 | Validators (Plutus V3), unit and property tests | |
| [MeshJS](https://meshjs.dev) 2.0.1 | Transaction building, wallets | Two workarounds, proven on the devnet: the combined pool + vote certificate is pushed by hand; a DRep key witness is added with `signTxWitnesses`. |
| [Yaci DevKit](https://devkit.yaci.xyz) | Local devnet with 60 s epochs | |
| Hono, SQLite (`node:sqlite`), React, Vite, Playwright, axe | Backend, frontend, end-to-end and accessibility tests | |

## Deployments

Generated from `deployments/<network>.json` by `demo/src/deployments.ts`; `just -f demo/Justfile check` fails when this table is out of date. Devnet deployments are throwaway and not listed.

The validators are deployed on **Preview** rather than preprod: its epochs last one day instead of five, so stake delegation and the first rewards show up within days. The same scripts deploy to preprod (`deploy preprod`); nothing in the code is specific to either network.

<!-- deployments:start (generated by demo/src/deployments.ts; do not edit) -->
| Item | preview | preprod |
|---|---|---|
| Loan script hash = position token policy id | `d42b6f8e0a48b4dddded7d55388f7f5d802e0a4afd5e618bf9433208` | not deployed yet |
| Loan script address (offers) | `addr_test1wr2zkmuwpfytfhwaa4742wy00awcqts2ft74ucvtl9pnyzqrrj369` | not deployed yet |
| Loan reference script | `788fc8626f0f249537fb8589929fc28f6890cd52c6a1e63663e82f101f1de5a9#0` | not deployed yet |
| Settings NFT policy id | `8da57d6f57e66d3e2eee3188c976a5151d6ae3459ce480acc12c0624` | not deployed yet |
| Price record NFT policy id | `2fe09aa24071b113ceceb12d618980417ebeb1eedb50da3d0a268453` | not deployed yet |
| Admin script hash (M-of-N) | `744540290b77700fafcbbe6478edad0a1a18caa32bf8f7a6d55f729c` (1 of 1) | not deployed yet |
| Principal token | tUSDC `0ebd55ee18167032266fdac80af19716b1feca696a495a1e14ae6958` | not deployed yet |
| Treasury | `addr_test1qppsnj76fptnm8frrpda7wejx2pca4dt7dernfjy6vh2kj0v6qc2zrvrw5mdqwjw3l5mms0pgzxak7325m2wp2nph6tq575hlk` | not deployed yet |
| Deployed | 2026-12-12 | not deployed yet |
<!-- deployments:end -->

Offers sit at the loan script's address. An active or ended loan sits at the same script with its own position's stake script as the staking part, so each loan has its own address under one script hash.

## Honest limitations

- **The price is published by the protocol.** The price record has its own admin key (1-of-1), separate from the M-of-N admin that governs Settings, and the backend's price job holds only that key. On preview and preprod a new price applies five minutes after it is proposed (at once on the devnet). The chain only checks that it is fresh and inside the Settings bounds (0.01 to 100 USD per ADA). It is read once, when an offer is taken, and never again: no liquidation can be triggered by it.
- **What the admin can change under a running loan.** Only the treasury share of future reward withdrawals, capped at 20% on chain; a Settings change applies one day after it is proposed on preview and preprod (at once on the devnet). Settings can never be closed. Every other value a loan uses is copied into it when it is taken.
- **Small reward withdrawals.** The treasury output needs about 1 ADA, so withdrawing a small balance pays the treasury more than its 10%; withdraw at 10 ADA or more (spec 13.3). A lender who delegates to their own 100%-margin pool collects the yield as operator and the treasury gets nothing (spec 13.2).
- **No liquidation means real risk for lenders.** If ADA falls further than the collateral ratio covers, a borrower can walk away and the lender keeps ADA worth less than the loan. The risk labels come from a back-test of every start day since April 2018 ([`docs/v1/backtest/`](docs/v1/backtest/)); they describe the past, not a promise.
- **Rewards are slow at first.** The collateral earns from about the 4th epoch after it lands: about 20 days on mainnet, so a 30-day loan earns for only about its last 10 days. Longer terms and Keep lending suit lenders better.
- **After a default the old vote stays** until the lender side closes the position: nobody holds a current borrower token (spec 12.8).
- **Custom payout addresses survive a transfer.** A new token holder must change them; the app warns on every card.
- **Each position has its own stake script**, carried inline in the transactions that use it, so fees are higher than with a shared script (estimated from the vote trial at up to about 0.5 ADA a transaction). The lender pays a 2 ADA stake deposit per position, refunded at Close.
- **No early repayment, no partial repayment, no marketplace UI** (spec 9).
- **Not audited.** Nor is ContractsLibrary (pre-release).
- **Devnet rewards are huge**: one pool takes the whole devnet reserve. The demo shows where rewards go, not how big they are.

## Run it locally

**1. Tools** (macOS shown)

| Tool | Version | Install |
|---|---|---|
| Node.js + npm | 24+ | `brew install node` |
| just | 1.40+ | `brew install just` |
| Aiken | 1.1.24 | `brew install aiken-lang/tap/aiken` |
| Java (for Yaci) | 21 | `brew install openjdk@21` |
| Yaci DevKit | 0.12.0 | `npm install -g @bloxbean/yaci-devkit` |
| jq, gitleaks, semgrep, shellcheck | any recent | `brew install jq gitleaks semgrep shellcheck` |

```bash
just doctor   # lists anything missing or too old; safe to run any time
just build    # validators first (writes blueprint/plutus.json), then the SDK
just check    # the full gate: format, lint, types, tests, audit, gitleaks, semgrep
```

> Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it starts and kills any running devnet. `just doctor` reads the version safely.

**2. The devnet demo** (no keys needed): [`DEMO.md`](DEMO.md) has what to click.

```bash
just demo        # devnet, deploy, wallets, price, positions in every state, backend, frontend
                 # → http://localhost:5173  (API http://localhost:8787)
DEMO_E2E_WALLETS=1 just demo   # the same, with the e2e wallets in the wallet picker
just e2e         # Playwright: UC1 to UC9 and the edge cases (about 15 min)
just demo-down   # stop what the demo started; `just demo fresh` starts from a clean chain
```

A second copy can run next to a live demo, on its own ports and wallets, attached to the same devnet (it never starts or stops one):

```bash
just -f demo/Justfile side        # backend 5330, frontend 5331
just -f demo/Justfile e2e-side    # the end-to-end specs against it
just -f demo/Justfile side-down
```

`just verify` drives the real app once with the demo wallets (faucet, post with a payout address, borrow, claim a defaulted loan, a bad link, dark mode) and saves a screenshot per state to `demo/verify-artifacts/`. It needs a running stack: `VERIFY_URL` (default `http://localhost:5351`), e.g. `VERIFY_URL=http://localhost:5173 just verify`. It creates real devnet loans and is not part of `just check`.

**3. Preview (the deployed network)**

```bash
just frontend    # backend and frontend against the Preview deployment; use a CIP-30 wallet on Preview
```

To deploy your own copy instead (Preview or preprod):

```bash
just -f off-chain/Justfile keygen          # once; then fund the deployer and price signer with test ADA
just -f off-chain/Justfile deploy preview  # writes deployments/preview.json
(cd demo && npx tsx src/deployments.ts --write)   # refresh the table above
```

Set `BLOCKFROST_PROJECT_ID` to a Blockfrost Preview project id in the root `.env` (created from [`.env.example`](.env.example), which already names Preview). The backend sends the key to Blockfrost; it never reaches the browser.

**4. Work on one part.** Each component has its own `AGENTS.md`. Read the root [`AGENTS.md`](AGENTS.md) first.

| Part | Fast loop |
|---|---|
| on-chain | `cd on-chain && aiken check` |
| off-chain SDK | `just -f off-chain/Justfile check` · `integration` (needs a devnet) |
| backend | `just -f backend/Justfile check` · `dev` |
| frontend | `just -f frontend/Justfile check` · `dev-mock` (no chain or backend needed) |
| demo | `just -f demo/Justfile check` · `plan` (what `up` would do, touches nothing) |

## Test funds

On every test network (devnet, preview, preprod) the app offers test money; on mainnet it offers none, and the backend refuses to run a faucet there.

| | devnet | preview / preprod |
|---|---|---|
| tUSDC (lenders) | 500 per claim, from the faucet wallet | 500 per claim, from the faucet wallet |
| tADA (borrowers) | 1,000 per claim, from the faucet wallet | the official [Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet) (captcha, never automated): one click copies your address and opens it. The faucet wallet gives no tADA unless `FAUCET_ADA_AMOUNT` is set |
| Limit | one claim per asset per address, and per IP, every minute | every 6 hours |

Where: a quiet **Test funds** chip in the header (in the wallet menu on a phone) opens two rows, tUSDC and tADA. Lend offers "Get 500 test tUSDC" when the amount is above your balance; Borrow offers "Get test ADA" when no offer is affordable.

How: the backend holds one key, `FAUCET_MNEMONIC`, for a plain wallet that only **sends**. It never mints. tUSDC's policy is "signed by the deployer", unchanged: `deploy` pre-funds the faucet wallet with 1,000,000 tUSDC, and `fund-faucet` tops it up. On the devnet the faucet wallet tops itself up with ADA from Yaci, and asks the deployer to mint more tUSDC when it runs out (devnet keys are throwaway). Claims are kept in SQLite (`BACKEND_DATA_DIR/faucet-<network>.sqlite`), so a restart keeps the limits.

```bash
just -f off-chain/Justfile keygen          # writes FAUCET_MNEMONIC to off-chain/.env (gitignored) if missing
just -f off-chain/Justfile faucet-address  # the faucet wallet: send it tADA on preview/preprod
just -f off-chain/Justfile fund-faucet 1000000 0   # the deployer mints tUSDC (and sends tADA) to it
```

| Key (root `.env`; the mnemonic in `off-chain/.env`) | Default | Use |
|---|---|---|
| `FAUCET_MNEMONIC` | none | the faucet wallet; without it the faucet is off (no chip) |
| `FAUCET_USDC_AMOUNT` | `500` | whole tUSDC per claim |
| `FAUCET_ADA_AMOUNT` | `1000` devnet, `0` elsewhere | whole tADA per claim; `0`: only the external faucet link |
| `FAUCET_COOLDOWN_SECONDS` | `60` devnet, `21600` elsewhere | one claim per asset per address in this window |
| `FAUCET_CLAIMS_PER_IP` | `1` | claims per asset per IP in the window |

API: `GET /api/faucet[?address=]` and `POST /api/faucet { address, asset: "usdc" | "ada" }` ([`docs/v1/INTERFACES.md`](docs/v1/INTERFACES.md) 4.2). The devnet test: `just -f backend/Justfile devnet-faucet`.

## How it is tested

Every rule, never-possible item and edge case in [`docs/v1/STATE_MACHINES.md`](docs/v1/STATE_MACHINES.md) has a passing and a failing test in each layer named on its row, and the test's name carries the rule id. A script fails the build if any id has no test.

- **On-chain** (Aiken): unit and property tests per transition, and 98 attack tests (`SEC-02` to `SEC-14`): a valid transaction for each action, changed one way at a time (one unit short, a redirected payout, one output paying two loans, junk tokens, an oversized datum, a missing signature, a time range off by 1 ms, swapped datums, an extra mint, a second loan input). Every attack is refused.
- **Mutation testing of the validators**: a script removes or weakens each condition in the validators, one at a time, and the build fails if the tests still pass. It found one rule whose test failed for an unrelated reason; it now has its own tests.
- **The SDK against the compiled scripts**: random sequences of actions (fast-check); every transaction the SDK builds must pass the real scripts, and everything the SDK refuses must also be refused by them. It found a real bug (a notice transaction's time range was too wide for short terms), now fixed.
- **A formal model** of the loan state machine in [Quint](https://quint-lang.org): value is conserved, collateral only ever reaches the borrower or, after a default, the lender, one offer backs at most one loan, and no open position gets stuck.
- **Costs and deployments**: each validator's memory and CPU per action and its size are recorded, and a change that makes any of them more than 5% worse fails the build. The scripts in `deployments/*.json` must match a fresh build.
- **Devnet**: every flow through the SDK, and adversarial transactions the node must refuse.
- **End to end** (Playwright, [`demo/e2e/`](demo/e2e/)): UC1 to UC9 from both sides in separate browser contexts, with the chain state checked through the API; an axe accessibility scan of every screen. `just verify` drives the real app on a devnet and saves a screenshot of every state.
- **Rules in code, not prose**: shared input/output examples keep the rule copies in each component in agreement with the spec; lints enforce component boundaries and frontend conventions; [`AGENTS.md`](AGENTS.md) lists each rule with what enforces it.

| Command | What it runs | When |
|---|---|---|
| `just check` | format, lint, types, all unit and property tests, rule ids, architecture, costs, deployments, audit, secrets, semgrep (about a minute) | every change; CI on every push |
| `just deep` | validator mutation testing, 10,000-run fuzzing, 5,000 SDK-against-script sequences, the formal model, SDK mutation testing | nightly in CI, and before changing a contract |
| `just test` | everything above `check` needs plus the devnet integration tests | before a release |
| `just verify` | the real app on a devnet, with screenshots | after a UI change |

## Repository layout

```
coredano/
├── on-chain/       # Aiken validators: yieldloan (loan), stake, price, settings, admin
├── off-chain/      # SDK: codecs, transaction builders, deploy, faucet, price updater (MeshJS)
├── backend/        # indexer and REST API, price job, optional reward keeper (Hono, SQLite)
├── frontend/       # web app: Lend, Borrow, Portfolio, Position (React, Vite)
├── demo/           # devnet demo, seeding, end-to-end specs (DEMO.md)
├── devnet/         # Yaci DevKit devnet and integration test
├── blueprint/      # CIP-57 blueprint, written by the on-chain build
├── deployments/    # one file per network with the deployed addresses
├── spec/           # the protocol and product specification (v1.md first)
├── docs/v1/        # interfaces, state machines and test checklist, back-test, stream status
└── AGENTS.md       # rules for coding agents (CLAUDE.md imports it)
```

## Team

Coredano

- Marko Lazic ([@markolazic01](https://github.com/markolazic01))
- Cristian Conache ([@conache](https://github.com/conache))
