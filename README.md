# YieldLoan

**Lend stablecoins, get paid in ADA. Borrow against your ADA with no interest and no liquidation.**

https://github.com/user-attachments/assets/01fe9ead-315c-4cd6-9809-f27d28cdb94e

*The 90-second film. If it doesn't play here, [watch it on our site](https://coredano.onrender.com/media/YieldLoan-Share.mp4).*

**Try it:** <https://coredano.onrender.com/app/> on the Cardano Preview test network. It is on free hosting, so the first load can take a minute.

Set your wallet to Preview and use the app's **Test funds** button.

**Pitch:** [YieldLoad-Pitch.pdf](YieldLoad-Pitch.pdf)

## Who it helps

- **ADA holders** who need dollars but don't want to sell. They pay no cash interest, face no liquidation, and keep their governance vote.
- **Stablecoin holders and treasuries** who want a return. They earn 90% of the staking rewards on the borrower's locked ADA.

## What's new

The staking rewards are the interest. With no interest rate, there is nothing to liquidate when the price moves.

Each side of a loan is a token in a wallet. Either side can sell its position.

## A loan in five steps

1. **Offer.** A lender posts an amount, a collateral ratio (250, 300 or 400%) and a term (30, 90 or 180 days).
2. **Take.** A borrower locks ADA worth that ratio of the amount, at the current price, and receives the stablecoin.
3. **Earn.** The locked ADA keeps staking. 90% of the rewards go to the lender, 10% to the protocol.
4. **End.** The borrower repays the same amount and gets the ADA back. If they miss the repayment window and its grace period, the lender takes the ADA.
5. **Trade.** Whoever holds a side's token owns that side.

**An example from the pitch.** A lender funds 10,000 USDCx for 90 days and earns about $78 worth of ADA.

Re-lent on the same terms, and if ADA holds its price, that is about 3.2% a year. Real rewards and prices vary.

## For the judges

- **Technical execution:** Aiken contracts in [`on-chain/`](on-chain/), a TypeScript SDK in [`off-chain/`](off-chain/), an indexer and API in [`backend/`](backend/), and a React app in [`frontend/`](frontend/). See [How it works](#how-it-works).
- **Innovation:** [Who it helps](#who-it-helps), [What's new](#whats-new) and the [pitch](YieldLoad-Pitch.pdf).
- **Completion:** live on Preview ([try it](https://coredano.onrender.com/app/)). Every lender and borrower flow has an end-to-end test.
- **Security:** [How it is tested](#how-it-is-tested) and [Honest limitations](#honest-limitations).
- **cardano-init and ContractsLibrary:** the first commit (`b582e8d`) is the cardano-init scaffold, and our build, test and local-chain commands come from it. See [Libraries](#libraries).

## How it works

Each offer is a **position** held by the loan contract.

While a loan runs, the locked ADA is staked through a small contract made just for that position. It splits the rewards by rule: the lender picks the stake pool, and the borrower picks the vote.

The price is read once, when the loan starts. A later drop never forces a sale.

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

**Repaying.** On Preview, repayment opens 7 days before the due date and stays open through a 3-day grace period. After that, the lender can claim the ADA.

**At the end of the term**, the loan does what the lender chose when posting the offer:

- **Pay back:** the loan ends.
- **Keep lending:** repayments go back on offer until a date.
- **Auto-renew:** the loan renews until either side gives notice.

## How it is tested

Every rule in the specification has a test that must pass and a test that must fail. The build fails if a rule has no test.

- **Attack tests (98).** We take a valid transaction for each action and change one thing: one unit short, a redirected payout, one output paying two loans, a missing signature, a time 1 ms off. The contracts refuse every one.
- **Mutation testing.** A script removes or weakens each check in the contracts, one at a time. If the tests still pass, the build fails. This found one rule whose test passed for the wrong reason.
- **SDK against the real contracts.** Random sequences of actions. Every transaction the app builds must pass the contracts, and everything the app refuses, the contracts must refuse too. This found a real bug affecting short terms, now fixed.
- **A formal model.** It checks that no value is created or lost, the ADA only goes to the borrower or (after a default) the lender, one offer backs one loan, and no position gets stuck.
- **Cost limits.** A change that makes any contract more than 5% bigger or costlier fails the build.
- **End to end.** Every flow from both sides in real browsers on a local chain, plus an accessibility scan of every screen.

All fast checks run on every push in CI, in about a minute. The slow ones run nightly.

## Honest limitations

- **Lenders carry real risk.** With no liquidation, if ADA falls further than the collateral covers, the borrower can walk away. The app's risk labels come from a [back-test](docs/v1/backtest/) of every start day since April 2018. They describe the past, not a promise.
- **The protocol publishes the price.** It uses its own key, separate from the admin. The contract only checks that the price is fresh and between 0.01 and 100 USD per ADA.
- **The admin can change little under a running loan.** Only the protocol's share of future rewards, capped at 20%, and on Preview only one day after proposing it.
- **Rewards start slowly.** On mainnet they arrive about 20 days after a loan starts, so a 30-day loan earns for about 10 days.
- **Fees are higher than with a shared contract.** Up to about 0.5 ADA a transaction (our estimate), plus a 2 ADA stake deposit per position, refunded at the end.
- **Not built yet:** early or partial repayment, a marketplace screen, and Pyth prices for mainnet.
- **Not audited.** Neither is ContractsLibrary, which is pre-release.

A few smaller edge cases are listed in the details (see [Going deeper](#going-deeper)).

## Libraries

From ContractsLibrary (v0.2.0) we use:

- **Settings**, twice: for the protocol settings and for the price record. Each change is proposed first and applied later.
- **The smart-wallet signature check**, for the multi-signature admin.
- **The zero-withdrawal credential**, so the admin can approve changes without holding funds.

We left out its authorization, vesting, DAO, event-triggered and upgradeability modules. The reasons are in the details.

We also use [Aiken](https://aiken-lang.org) for the contracts, [MeshJS](https://meshjs.dev) for transactions and wallets, and [Yaci DevKit](https://devkit.yaci.xyz) for the local chain.

## Deployments

The contracts are deployed on **Cardano Preview**. These are the script addresses and policy IDs:

<!-- deployments:start (generated by demo/src/deployments.ts; do not edit) -->
| Item | preview |
|---|---|
| Loan script hash = position token policy id | `d42b6f8e0a48b4dddded7d55388f7f5d802e0a4afd5e618bf9433208` |
| Loan script address (offers) | `addr_test1wr2zkmuwpfytfhwaa4742wy00awcqts2ft74ucvtl9pnyzqrrj369` |
| Loan reference script | `788fc8626f0f249537fb8589929fc28f6890cd52c6a1e63663e82f101f1de5a9#0` |
| Settings NFT policy id | `8da57d6f57e66d3e2eee3188c976a5151d6ae3459ce480acc12c0624` |
| Price record NFT policy id | `2fe09aa24071b113ceceb12d618980417ebeb1eedb50da3d0a268453` |
| Admin script hash (M-of-N) | `744540290b77700fafcbbe6478edad0a1a18caa32bf8f7a6d55f729c` (1 of 1) |
| Principal token | tUSDC `0ebd55ee18167032266fdac80af19716b1feca696a495a1e14ae6958` |
| Treasury | `addr_test1qppsnj76fptnm8frrpda7wejx2pca4dt7dernfjy6vh2kj0v6qc2zrvrw5mdqwjw3l5mms0pgzxak7325m2wp2nph6tq575hlk` |
| Deployed | 2026-12-12 |
<!-- deployments:end -->

## Run it locally

You need Node 24+, just, Aiken 1.1.24, Java 21 and Yaci DevKit 0.12.0.

```bash
git clone https://github.com/markolazic01/coredano.git && cd coredano
cp .env.example .env   # for Preview, set BLOCKFROST_PROJECT_ID
just doctor            # lists anything missing or too old
just build             # contracts first, then the SDK
just test              # all tests, including the local-chain integration tests
just check             # the fast checks CI runs, about a minute
```

Run the app with one command:

```bash
just frontend          # the app against the Preview deployment
just demo              # or: a local chain with loans in every state → http://localhost:5173 (stop: just demo-down)
```

> Never run `yaci-devkit --version` or any bare `yaci-devkit` command: it kills a running devnet. `just doctor` reads the version safely.

What to click in the local demo: [`DEMO.md`](DEMO.md).

### Test funds

The app's **Test funds** button gives 500 test tUSDC per claim.

On Preview it links to the official Cardano faucet for test ADA. The local demo gives 1,000 test ADA. There is no faucet on mainnet.

## Going deeper

[`docs/v1/README-details.md`](docs/v1/README-details.md) has every flow and its test, what the contract enforces versus the app, why we left out each library module, faucet setup and limits, more run commands, and the smaller edge cases. The full specification is [`spec/v1.md`](spec/v1.md).

## Team

Coredano

- Marko Lazic ([@markolazic01](https://github.com/markolazic01))
- Cristian Conache ([@conache](https://github.com/conache))
