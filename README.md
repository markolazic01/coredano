# YieldLoan

**Lend stablecoins, get paid in ADA. Borrow against your ADA with no cash interest and no liquidation.**

[![check](https://github.com/markolazic01/coredano/actions/workflows/check.yml/badge.svg)](https://github.com/markolazic01/coredano/actions/workflows/check.yml)

https://github.com/user-attachments/assets/01fe9ead-315c-4cd6-9809-f27d28cdb94e

*The 90-second film. If it doesn't play here, [watch it on our site](https://coredano.onrender.com/media/YieldLoan-Share.mp4).*

**Website:** <https://coredano.onrender.com> · **Pitch:** [YieldLoan-Pitch.pdf](YieldLoan-Pitch.pdf)

## Try it

It runs on the Cardano Preview test network, with test money only.

1. Install a Cardano browser wallet, such as Lace or Eternl, and switch it to **Preview**.
2. Open <https://coredano.onrender.com> and click **Launch app**. It is on free hosting, so the first load can take a minute.
3. Connect your wallet and open **Test funds**: get test tUSDC there, and follow its link to the Cardano faucet for test ADA.
4. **Lend** tUSDC, or **Borrow** against your test ADA.

## Who it helps

- **Stablecoin holders and treasuries** who want a return paid in ADA, for example to help pay a team in ADA. They earn 90% of the staking rewards on the borrower's locked ADA.
- **ADA holders** who need dollars but don't want to sell. They pay no cash interest, are never force-sold when the price drops, and keep their governance vote.

## What's new

Lending markets like Liqwid, Aave and Kamino charge interest and liquidate collateral when prices fall. YieldLoan does neither.

The staking rewards are the interest. The price is read once, when the loan starts, so a later drop never forces a sale.

Lenders are protected by collateral of 250 to 400% instead. 300% means you lock $300 of ADA to borrow $100.

Your side of the loan is a token in your wallet. Sell or send it, and the new holder takes over.

## A loan in five steps

1. **Offer.** A lender posts an amount, a collateral level and a term (30, 90 or 180 days).
2. **Take.** A borrower locks the ADA and receives the stablecoin.
3. **Earn.** The locked ADA keeps staking. 90% of the rewards go to the lender, 10% to the protocol.
4. **End.** The borrower repays the same amount and gets the ADA back. If they miss the repayment window and its grace period, the lender takes the ADA.
5. **Trade.** Either side can sell its token at any time.

**An example from the pitch.** A lender funds 10,000 USDCx for 90 days at 300% collateral. The model assumes a 2.1% annual staking rate and 85 days of rewards. Cardano pays rewards per five-day epoch. A 90-day loan spans 18 epochs and the model counts 17.

At a flat ADA price, the lender’s 90% share comes to about $132 in ADA over 90 days (1.32%). Reinvesting on the same terms would give an estimated 5.46% APY.

The borrower's cost is the staking income they gave up. Real rewards and prices vary. The live app uses test tUSDC in place of USDCx.

## The business

The protocol keeps 10% of the staking rewards. Under the same assumptions, that works out to about $59.50 a year per 10,000 USDCx on loan.

The pitch puts USDCx supply on Cardano at $39.9 million in mid-December 2026. A proposed vault would split treasury funds into loans that come due a month apart.

Our ask: one introduction to a treasury manager, to test which terms they would fund. More in the [pitch](YieldLoan-Pitch.pdf).

## For the judges

- **Technical execution:** Aiken contracts in [`on-chain/`](on-chain/), a TypeScript SDK in [`off-chain/`](off-chain/), an indexer and API in [`backend/`](backend/), and a React app in [`frontend/`](frontend/).
- **Innovation:** staking rewards replace interest, so there is nothing to liquidate. See [What's new](#whats-new).
- **Completion:** live on Preview ([try it](#try-it)). Every lender and borrower flow has an end-to-end test.
- **Security:** [How it is tested](#how-it-is-tested) and [Honest limitations](#honest-limitations).
- **cardano-init and ContractsLibrary:** the first commit (`b582e8d`) is the cardano-init scaffold, and our build, test and local-chain commands come from it. See [Libraries](#libraries).

## How it works

Each offer is a **position** held by the loan contract.

While a loan runs, the locked ADA is staked through a small contract made just for that position. It splits the rewards by rule: the lender picks the stake pool, and the borrower picks the vote.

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

**At the end of the term**, the loan does what the lender chose: **Pay back** (it ends), **Keep lending** (repayments go back on offer until a date) or **Auto-renew** (it renews until either side gives notice).

## How it is tested

Every rule in the specification has a test that must pass and a test that must fail.

- **[98 attack tests](on-chain/lib/yieldloan/tests/attacks.ak).** A valid transaction for each action, changed one thing at a time: one unit short, a redirected payout, a missing signature, a time 1 ms off. The contracts refuse every one.
- **[Mutation testing](scripts/mutate-onchain.mjs).** Each check in the contracts is removed or weakened in turn; the tests must then fail. This found one rule whose test passed for the wrong reason.
- **[The SDK against the real contracts](off-chain/src/yieldloan/validator.model.test.ts).** Random sequences of actions: what the app builds must pass the contracts, and what it refuses they must refuse. This found a real bug affecting short terms, now fixed.
- **[A formal model](off-chain/formal/yieldloan.qnt)** in Quint, checked by simulation and bounded model checking: no value is created or lost, the ADA only goes to its rightful owner, and no position gets stuck.
- **End to end.** Every flow from both sides in real browsers on a local chain, plus an accessibility scan of every screen.

[CI](.github/workflows/check.yml) runs the fast checks on every push, in about a minute. The slow ones run nightly.

## Honest limitations

- **Lenders carry real risk.** If ADA falls further than the collateral covers, the borrower can walk away. The app's risk labels come from a [back-test](docs/v1/backtest/) since April 2018: the past, not a promise.
- **The protocol publishes the price**, with its own key. If that key were stolen, open offers could be taken with too little collateral. Running loans are safe: the price is read only when a loan starts. On Preview a new price applies after 5 minutes, a price older than 1 hour is refused, and it must be between 0.01 and 100 USD per ADA.
- **The admin is an M-of-N script, 1-of-1 on Preview**, and the treasury is a single key. The admin can pause new offers and takes, and change settings for new loans. Under a running loan it can only raise the protocol's share of future rewards, to at most 20%, a day after proposing it. So lenders get 90% of rewards, or at least 80% if the protocol raises its share.
- **Rewards arrive late**: the first about 20 days after a loan starts on mainnet, the last about two weeks after repayment.
- **Fees are higher than with a shared contract**: up to about 0.5 ADA a transaction (our estimate), plus a 2 ADA deposit per position, refunded at the end.
- **Not built yet:** early or partial repayment, a marketplace screen, and Pyth prices for mainnet.
- **Not audited**, and neither is ContractsLibrary (pre-release). We need an audit and stronger price controls before real funds.

## Libraries

From ContractsLibrary (v0.2.0) we use:

- **Settings**, twice: for the protocol settings and for the price record. Each change is proposed first and applied later.
- **The smart-wallet signature check**, for the M-of-N admin.
- **The zero-withdrawal credential**, so the admin can approve changes without holding funds.

We left out its authorization, vesting, DAO, event-triggered and upgradeability modules; the reasons are in the details. We also use [Aiken](https://aiken-lang.org), [MeshJS](https://meshjs.dev) and [Yaci DevKit](https://devkit.yaci.xyz).

## Deployments

The contracts are deployed on **Cardano Preview**. The hackathon organisers confirmed that Preview is accepted in place of preprod. You don't need any of this to try the app.

<!-- deployments:start (generated by demo/src/deployments.ts; do not edit) -->
| Item | preview |
|---|---|
| Loan script hash = position token policy id | `d42b6f8e0a48b4dddded7d55388f7f5d802e0a4afd5e618bf9433208` |
| Loan script address (offers) | [`addr_test1wr2zkmuwpfytfhwaa4742wy00awcqts2ft74ucvtl9pnyzqrrj369`](https://preview.cardanoscan.io/address/addr_test1wr2zkmuwpfytfhwaa4742wy00awcqts2ft74ucvtl9pnyzqrrj369) |
| Loan reference script | `788fc8626f0f249537fb8589929fc28f6890cd52c6a1e63663e82f101f1de5a9#0` |
| Settings script address | `addr_test1wzx62lt02lnx603waccc3jtk552366hrgkwwfq9vcykqvfq93vwu2` |
| Settings NFT policy id | `8da57d6f57e66d3e2eee3188c976a5151d6ae3459ce480acc12c0624` |
| Price record script address | `addr_test1wqh7px4zgpcmzy7we6cj6cvfspqha043amd4pk3apgngg5cgcrsmg` |
| Price record NFT policy id | `2fe09aa24071b113ceceb12d618980417ebeb1eedb50da3d0a268453` |
| Admin script hash (M-of-N) | `744540290b77700fafcbbe6478edad0a1a18caa32bf8f7a6d55f729c` (1 of 1) |
| Price admin script hash (M-of-N) | `b94955a86a429f6d67c083ba1d943f335068539855c340c31ded0736` (1 of 1) |
| Staking script of each position | made per position from the template in the deployment file |
| Principal token | tUSDC `0ebd55ee18167032266fdac80af19716b1feca696a495a1e14ae6958` |
| Treasury | `addr_test1qppsnj76fptnm8frrpda7wejx2pca4dt7dernfjy6vh2kj0v6qc2zrvrw5mdqwjw3l5mms0pgzxak7325m2wp2nph6tq575hlk` |
| Deployed | 2026-12-12 |
<!-- deployments:end -->

## Run it locally

You need Node 24+, just, Aiken 1.1.24, Java 21 and Yaci DevKit 0.12.0.

```bash
git clone https://github.com/markolazic01/coredano.git && cd coredano
cp .env.example .env   # for Preview, set BLOCKFROST_PROJECT_ID (free at blockfrost.io)
just doctor            # lists anything missing or too old
just build             # contracts first, then the SDK
just test              # contract and SDK tests, plus cardano-init's local-chain smoke test
just check             # the fast checks CI runs, about a minute
```

Run the app with one command:

```bash
just frontend          # the app against the Preview deployment (needs BLOCKFROST_PROJECT_ID in .env)
just demo              # or: a local chain with loans in every state → http://localhost:5173 (stop: just demo-down)
```

What to click in the local demo: [`DEMO.md`](DEMO.md).

### Test funds

The app's **Test funds** button gives 500 test tUSDC per claim. On Preview it links to the official Cardano faucet for test ADA; the local demo gives 1,000 test ADA. There is no faucet on mainnet.

## Going deeper

[`docs/v1/README-details.md`](docs/v1/README-details.md) has every flow and its test, what the contract enforces versus the app, why we left out each library module, faucet setup, more run commands, and smaller edge cases. The full specification is [`spec/v1.md`](spec/v1.md).

## Team

Coredano

- Marko Lazic ([@markolazic01](https://github.com/markolazic01))
- Cristian Conache ([@conache](https://github.com/conache))
