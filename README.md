# YieldLoan

**Lend stablecoins, get paid in ADA. Borrow against your ADA with no interest and no liquidation.**

https://github.com/user-attachments/assets/01fe9ead-315c-4cd6-9809-f27d28cdb94e

*The 90-second film. If it doesn't play here, [watch it on our site](https://coredano.onrender.com/media/YieldLoan-Share.mp4).*

**Try it:** <https://coredano.onrender.com/app/> on the Cardano Preview test network (free hosting, so the first load can take a minute). Set your wallet to Preview and use the app's **Test funds** button. **Pitch:** [YieldLoad-Pitch.pdf](YieldLoad-Pitch.pdf).

## Who it helps

- **ADA holders** who need dollars but don't want to sell. They pay no cash interest, face no liquidation, and keep their governance vote.
- **Stablecoin holders and treasuries** who want a return. They earn 90% of the staking rewards on the borrower's locked ADA.

**What's new:** the staking rewards are the interest. No interest rate means nothing to liquidate when the price moves. Each side of a loan is a token, so either side can sell its position.

## A loan in five steps

1. **Offer.** A lender posts an amount, a collateral ratio (250, 300 or 400%), a term (30, 90 or 180 days) and what happens at the end.
2. **Take.** A borrower locks ADA worth `ratio × amount` at the current price and receives the stablecoin.
3. **Earn.** The locked ADA keeps staking: 90% of the rewards go to the lender, 10% to the protocol.
4. **End.** The borrower repays the same amount and gets the ADA back. If they miss the repayment window and its grace period, the lender takes the ADA.
5. **Trade.** Whoever holds a side's token owns that side.

**Example from the pitch:** 10,000 USDCx lent for 90 days earns the lender about $78 worth of ADA. Re-lent on the same terms, and if ADA holds its price, that is about 3.2% a year. Real rewards and prices vary.

## For the judges

| Criterion | Where to look |
|---|---|
| Technical execution | Aiken contracts in [`on-chain/`](on-chain/), a TypeScript SDK in [`off-chain/`](off-chain/), an indexer and API in [`backend/`](backend/), a React app in [`frontend/`](frontend/). [How it works](#how-it-works). |
| Innovation | [Who it helps](#who-it-helps) and the [pitch](YieldLoad-Pitch.pdf). |
| Completion | Live on Preview ([try it](https://coredano.onrender.com/app/)); all nine user flows have [end-to-end tests](docs/v1/README-details.md#every-flow-and-its-test). |
| Security | [How it is tested](#how-it-is-tested) and [Honest limitations](#honest-limitations). |
| cardano-init and ContractsLibrary | The first commit (`b582e8d`) is the cardano-init scaffold; `just build`, `just test` and the local chain come from it. [Libraries](#libraries). |

## How it works

Each offer is a **position** at the loan contract. While a loan runs, the locked ADA is staked through a small contract made for that position. It splits the rewards by rule: the lender picks the stake pool, the borrower picks the vote. The price is read once, at Take, so a later drop never forces a sale.

```mermaid
flowchart LR
  L([Lender<br/>holds the lender token])
  B([Borrower<br/>holds the borrower token])
  P[(Position<br/>at the loan contract)]
  S{{Staking contract<br/>of this position}}
  T[(Protocol treasury)]
  L -- "Offer: stablecoin in" --> P
  B -- "Take: ADA in, stablecoin out" --> P
  P -- "ADA staked through" --> S
  S -- "90% of rewards" --> L
  S -- "10% of rewards" --> T
  B -- "Repay: stablecoin in, ADA back" --> P
  P -- "Default: ADA to the lender" --> L
```

On Preview, repayment opens 7 days before the due date and closes when a 3-day grace period ends; from then on the lender can claim. At the end of the term the loan does what the lender chose: **Pay back** (it ends), **Keep lending** (repayments go back on offer until a date) or **Auto-renew** (it renews until either side gives notice).

Flows, the state diagram and what the contract enforces versus the app: [`docs/v1/README-details.md`](docs/v1/README-details.md). Full specification: [`spec/v1.md`](spec/v1.md).

## How it is tested

Every rule and edge case in [`docs/v1/STATE_MACHINES.md`](docs/v1/STATE_MACHINES.md) has a passing and a failing test named after it. The build fails if a rule has no test.

- **98 attack tests** (`SEC-02` to `SEC-14`): a valid transaction per action, changed one way at a time (one unit short, a redirected payout, one output paying two loans, a missing signature, a time 1 ms off). Every one is refused.
- **Mutation testing of the contracts**: each check is removed or weakened in turn, and the build fails if the tests still pass. It found one rule whose test passed for the wrong reason.
- **SDK against the compiled contracts**: random action sequences; every transaction the SDK builds must pass, and every SDK refusal must be a real contract refusal. It found a real bug (a time range too wide for short terms), now fixed.
- **A formal model** in [Quint](https://quint-lang.org): value is conserved, the ADA only reaches the borrower or, after a default, the lender, one offer backs one loan, no position gets stuck.
- **Costs**: a change that makes any contract's cost or size more than 5% worse fails the build.
- **End to end** ([`demo/e2e/`](demo/e2e/), Playwright): every flow from both sides on a local chain, plus an accessibility scan of every screen.

| Command | What it runs | When |
|---|---|---|
| `just check` | format, lint, types, unit and property tests, rule ids, architecture, costs, deployments, audit, secrets, semgrep (about a minute) | every change; CI on every push |
| `just deep` | contract mutation testing, 10,000-run fuzzing, 5,000 SDK-against-contract sequences, the formal model, SDK mutation testing | nightly in CI |
| `just test` | everything `check` runs, plus the local-chain integration tests | before a release |
| `just verify` | the real app on a local chain, with a screenshot of every state | after a UI change |

## Honest limitations

- **No liquidation means real risk for lenders.** If ADA falls further than the collateral covers, the borrower can walk away. The app's risk labels come from a [back-test](docs/v1/backtest/) of every start day since April 2018: the past, not a promise.
- **The protocol publishes the price**, with its own 1-of-1 key, separate from the admin. The contract checks only that it is fresh and between 0.01 and 100 USD per ADA.
- **Under a running loan, the admin can change only** the protocol's share of future rewards, capped at 20%, one day after proposing it on Preview and preprod.
- **Rewards start slowly**: about 20 days after the loan starts on mainnet, so a 30-day loan earns for about 10 days.
- **Fees are higher than with a shared contract** (up to about 0.5 ADA a transaction, estimated), plus a 2 ADA stake deposit per position, refunded at the end.
- **Not built yet:** early or partial repayment, a marketplace screen, Pyth prices for mainnet.
- **Not audited**, and neither is ContractsLibrary (pre-release).
- **Smaller edges:** the old vote stays after a default until the position closes, custom payout addresses survive a token sale, and very small reward withdrawals pay the treasury more than 10%. [Details](docs/v1/README-details.md#smaller-edges).

## Libraries

| Library | Used for |
|---|---|
| [ContractsLibrary](https://github.com/input-output-hk/contracts-library-aiken) v0.2.0 `settings` | The protocol settings and the price record, each changed by propose-then-apply |
| ContractsLibrary `smart_wallet` signature check | The M-of-N admin |
| ContractsLibrary zero-withdrawal credential | Lets the admin approve changes without holding funds |
| [Aiken](https://aiken-lang.org) v1.1.24, [MeshJS](https://meshjs.dev) 2.0.1, [Yaci DevKit](https://devkit.yaci.xyz) | Contracts, transactions and wallets, the local chain |

Rejected from ContractsLibrary: `authorization`, `vesting`, `dao`, `event_triggered` (CIP-113), `upgradeability`. [Why each one](docs/v1/README-details.md#libraries-used-and-rejected).

## Deployments

Live on **Preview**, whose one-day epochs show rewards within days; the same contracts deploy to preprod. Generated from `deployments/<network>.json`; `just -f demo/Justfile check` fails when it is out of date.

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

## Run it locally

Needs Node 24+, just, Aiken 1.1.24, Java 21 and Yaci DevKit 0.12.0 ([full list](docs/v1/README-details.md#more-ways-to-run-it)).

```bash
git clone https://github.com/markolazic01/coredano.git && cd coredano
cp .env.example .env   # for Preview, set BLOCKFROST_PROJECT_ID
just doctor            # lists anything missing or too old
just build             # contracts first, then the SDK
just test              # all tests, including the local-chain integration tests
just demo              # local chain with loans in every state → http://localhost:5173 (stop: just demo-down)
just frontend          # the app against the Preview deployment
```

> Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it kills a running devnet. `just doctor` reads the version safely.

What to click in the demo: [`DEMO.md`](DEMO.md). More commands (side-by-side demo, `just verify`, deploying your own copy): [details](docs/v1/README-details.md#more-ways-to-run-it).

### Test funds

The app's **Test funds** button gives 500 test tUSDC per claim. On Preview it links to the official Cardano faucet for test ADA; the local demo gives 1,000 tADA. It never runs on mainnet. Faucet setup and limits: [details](docs/v1/README-details.md#test-funds).

## Team

Coredano

- Marko Lazic ([@markolazic01](https://github.com/markolazic01))
- Cristian Conache ([@conache](https://github.com/conache))
