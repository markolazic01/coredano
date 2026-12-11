# YieldLoan

Peer to peer loans on Cardano where the lender is paid by the staking rewards of the borrower's collateral.

Built by team Coredano for the Cardano DevX Hackathon (10 to 13 December 2026).

## Overview

A borrower locks ADA and receives a loan in a native token, for example a stablecoin. While the loan is open, the locked ADA sits at an address made of two parts: the YieldLoan script as the payment part and the lender's stake key as the staking part. The collateral keeps earning staking rewards, and the ledger pays them to the lender. That is the interest.

- **No oracle.** The validator never needs a price.
- **No liquidation.** Terms are fixed when the loan opens. The borrower repays in time and gets the collateral back, or the lender claims the collateral after the deadline.
- **Peer to peer at the core.** Every offer and every loan is its own UTxO with its own position NFT.
- **Programmable stake credential (planned).** The collateral can be staked to a script instead of a key, so rewards can flow to a reward router or into a USDCx pool that lends through the same peer to peer offers. See [`spec/yieldloan.md`](spec/yieldloan.md#layers-and-build-order).
- **Optional premium.** A lender can ask for a repayment above the principal when staking rewards alone are not enough.

The protocol earns a fee on the principal when a loan opens.

### Loan lifecycle

| Step | Who | What happens |
| --- | --- | --- |
| Create offer | Lender | Locks the principal at the script with the loan terms and mints a position NFT |
| Cancel offer | Lender | Takes the principal back and burns the NFT |
| Accept offer | Borrower | Locks the ADA collateral under the lender's stake key, receives the principal and pays the protocol fee |
| Repay | Borrower | Pays the lender inside the repayment window and gets the collateral back |
| Claim default | Lender | Takes the collateral if the loan was not repaid by the end of the grace period |

## Status

Work in progress. This list is updated as parts land.

- [x] Project scaffold from cardano-init
- [x] ContractsLibrary added as a dependency
- [ ] `LoanTerms.lender_stake` becomes a stake credential (spec updated, `types.ak` pending)
- [ ] YieldLoan validator and its tests (the scaffold's gift card example is still in place until then)
- [ ] Reward router stake validator ([spec](spec/reward-router.md), draft)
- [ ] Minimal USDCx pool, only if everything above is done ([spec](spec/ylpool.md), draft)
- [ ] Off-chain transaction builders and devnet end to end test
- [ ] Preprod deployment
- [ ] Frontend

## Preprod deployment

Not deployed yet. The script addresses and policy IDs go here once the validators are on preprod.

| Item | Value |
| --- | --- |
| YieldLoan script hash (also the position NFT policy ID) | TBD |
| YieldLoan script address | TBD |
| Settings policy ID | TBD |
| Settings script address | TBD |
| Treasury smart wallet address | TBD |

Each loan sits at the YieldLoan payment credential combined with its lender's stake key, so every lender has a different loan address with the same script hash.

## Built with

- [cardano-init](https://github.com/input-output-hk/cardano-init) for the project scaffold
- [ContractsLibrary](https://github.com/input-output-hk/contracts-library) v0.2.0. The intended use, which lands together with the validator:
  - **Settings** keeps the protocol parameters (fee, duration bounds, repayment window, pause switch) in one NFT guarded UTxO that the validator reads as a reference input
  - **Smart Wallet** holds the protocol treasury
  - **Authorization helper** lets a lender be a key or a script
- [Aiken](https://aiken-lang.org) v1.1.24 for the validators (Plutus V3)
- [MeshJS](https://meshjs.dev) 2.0.1 for transaction building
- [Yaci DevKit](https://devkit.yaci.xyz) for the local devnet

## Team

Coredano

- Marko Lazic ([@markolazic01](https://github.com/markolazic01))
- Cristian Conache ([@conache](https://github.com/conache))

## Repository layout

```
coredano/
├── Justfile        # Task orchestration
├── on-chain/       # Aiken validators and their tests
├── off-chain/      # MeshJS transaction builders (TypeScript)
├── devnet/         # Yaci DevKit local devnet and integration test
├── blueprint/      # CIP-57 Plutus blueprint, written by the on-chain build
├── spec/           # Protocol specification in plain Markdown
├── AGENTS.md       # Scaffold guidance for coding agents (CLAUDE.md imports it)
└── README.md
```

## Getting started

You need [Aiken](https://aiken-lang.org) v1.1.24, [just](https://just.systems), Node.js with npm, and optionally [Yaci DevKit](https://devkit.yaci.xyz) for the devnet test. `npx cardano-init doctor` reports what is missing.

```bash
just build    # Build the validators first, then the off-chain library
just test     # On-chain tests, off-chain tests, then the devnet integration test
just clean    # Remove build artifacts
```

`just test` starts a throwaway local devnet for the integration test and tears it down afterwards. Without Yaci DevKit installed, that step is skipped.

Each component also has its own tasks. List them with `just -f <dir>/Justfile --list`.

## Configuration

- **Network.** `CARDANO_NETWORK` in `.env` selects the network for every component. `just build` and `just test` create `.env` from [`.env.example`](.env.example) on first run, set to `preprod`. It holds no secrets, and it is ignored by git because a running devnet rewrites it.
- **Secrets.** Copy [`off-chain/.env.example`](off-chain/.env.example) to `off-chain/.env.local` and fill in `DEMETER_API_KEY` (a [Demeter](https://demeter.run) key for preprod) and `MNEMONIC` (a throwaway test wallet). `.env.local` is ignored by git.
- **Local devnet.** While a local devnet is running, its connection details are written to `.env` and the off-chain code uses it instead of Demeter. No API key is needed in that mode.
