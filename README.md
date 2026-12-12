# YieldLoan

Peer to peer loans on Cardano where the lender is paid by the staking rewards of the borrower's collateral.

Built by team Coredano for the Cardano DevX Hackathon (10 to 13 December 2026).

## Overview

A borrower locks ADA and receives a loan in a native token, for example a stablecoin. While the loan is open, the locked ADA sits at an address made of two parts: the YieldLoan script as the payment part and the lender's stake key as the staking part. The collateral keeps earning staking rewards, and the ledger pays them to the lender. That is the interest.

- **No oracle.** The validator never needs a price.
- **No liquidation.** Terms are fixed when the loan opens. The borrower repays in time and gets the collateral back, or the lender claims the collateral after the deadline.
- **Peer to peer at the core.** Every offer and every loan is its own UTxO with its own position NFT.
- **Key or script stake credential.** The lender names the stake credential the collateral must carry. It can be a key or a script, so the rewards can go to a wallet or to a contract.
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

- [x] YieldLoan validator: create offer, cancel, accept, repay and claim default, with unit and property tests
- [x] Settings validator built on the ContractsLibrary Settings contract, with a check on every value it admits
- [x] Off-chain SDK: datum codecs and a transaction builder for each action
- [x] Backend: position indexer and API
- [x] Frontend: borrow, lend and portfolio
- [x] Devnet demo and end-to-end test (`just demo`, `just e2e`, see [`DEMO.md`](DEMO.md))
- [ ] Preprod deployment

Not built: the reward router and the pooled lender. Their drafts are in [`spec/reward-router.md`](spec/reward-router.md) and [`spec/ylpool.md`](spec/ylpool.md) as a roadmap.

## Preprod deployment

Not deployed yet. The script addresses and policy IDs go here once the validators are on preprod.

| Item | Value |
| --- | --- |
| YieldLoan script hash (also the position NFT policy ID) | TBD |
| YieldLoan script address | TBD |
| Settings policy ID | TBD |
| Settings script address | TBD |
| Treasury address | TBD |

Each loan sits at the YieldLoan payment credential combined with its lender's stake key, so every lender has a different loan address with the same script hash.

## Built with

- [cardano-init](https://github.com/input-output-hk/cardano-init) for the project scaffold
- [ContractsLibrary](https://github.com/input-output-hk/contracts-library) v0.2.0:
  - **Settings** keeps the protocol parameters (fee, duration bounds, repayment window, pause switch) in one NFT guarded UTxO. [`on-chain/validators/settings.ak`](on-chain/validators/settings.ak) wraps the library's mint and spend rules with our own check on the values, and the YieldLoan validator reads the UTxO as a reference input.
  - **Authorization helper** lets a lender who cancels an offer be a key or a script.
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
├── on-chain/       # Aiken validators (yieldloan, settings) and their tests
├── off-chain/      # SDK: codecs and MeshJS transaction builders, deploy scripts (TypeScript)
├── backend/        # Position indexer and API
├── frontend/       # Web app (Vite, React)
├── demo/           # Devnet demo and its end-to-end test
├── devnet/         # Yaci DevKit local devnet and integration test
├── blueprint/      # CIP-57 Plutus blueprint, written by the on-chain build
├── deployments/    # One file per network with the deployed addresses
├── spec/           # Protocol specification in plain Markdown
├── docs/           # Build plan and interface notes
├── AGENTS.md       # Scaffold guidance for coding agents (CLAUDE.md imports it)
└── README.md
```

## Run it locally

From a fresh clone to a running demo.

**1. Tools** (macOS shown; versions we run)

| Tool | Version | Install |
|---|---|---|
| Node.js + npm | 24+ (tested 26) | `brew install node` |
| just | 1.40+ | `brew install just` |
| Aiken | 1.1.24 | `brew install aiken-lang/tap/aiken` |
| Java (for Yaci) | 21 | `brew install openjdk@21` |
| Yaci DevKit | 0.12.0 | `npm install -g @bloxbean/yaci-devkit` |
| jq, gitleaks, semgrep | any recent | `brew install jq gitleaks semgrep` |

```bash
just doctor   # lists anything missing or too old; safe to run any time
```

**2. Build and check**

```bash
just hooks    # pre-commit hook (format + secret scan)
just build    # validators first (writes blueprint/plutus.json), then the SDK
just check    # the full gate: format, lint, types, tests, audit, gitleaks, semgrep
```

**3. Run the demo** (local devnet; no keys needed)

```bash
just demo        # ~3 min: devnet, deploy, 4 funded demo wallets, 12 offers, backend, frontend
                 # → http://localhost:5173  (API http://localhost:8787)
just e2e         # optional: Playwright end-to-end run against the demo
just demo-down   # stop what the demo started; `just demo fresh` starts from a clean chain
```

What to click: [`DEMO.md`](DEMO.md). Ports used: 8080, 10000 (devnet), 8787, 5173.

**4. Run the frontend on preprod**

```bash
just frontend    # backend on http://localhost:8787, frontend on http://localhost:5173
```

It reads the root `.env`, which `just build` creates from [`.env.example`](.env.example). Set `BLOCKFROST_PROJECT_ID` there to your own Blockfrost preprod project id, and connect a CIP-30 wallet (Eternl, Lace) that is on preprod. The backend sends the key to Blockfrost, so it never reaches the browser.

**5. Work on one part**

Each component has its own `AGENTS.md` with its commands. Read the root [`AGENTS.md`](AGENTS.md) first.

| Part | Fast loop |
|---|---|
| on-chain | `cd on-chain && aiken check` |
| off-chain SDK | `just -f off-chain/Justfile check` · `integration` (needs a devnet) |
| backend | `just -f backend/Justfile check` · `dev` |
| frontend | `just -f frontend/Justfile check` · `dev-mock` (no chain or backend needed) |

> Don't run `yaci-devkit --version`. The CLI has no version flag: it starts and kills any running devnet. `just doctor` reads the version safely.

## Configuration

- **Network.** `CARDANO_NETWORK` in the root `.env` selects the network for every component. `just build`, `just test` and `just frontend` create `.env` from [`.env.example`](.env.example) on first run, set to `preprod`. It is ignored by git because a running devnet rewrites it.
- **Provider key.** On preprod, set `BLOCKFROST_PROJECT_ID` in the root `.env`. Leave `INDEXER_URL` blank to use Blockfrost, or point it at another Blockfrost-compatible API.
- **Deployer key.** Only deploying needs one. `just -f off-chain/Justfile keygen` writes `DEPLOYER_MNEMONIC` to `off-chain/.env`, which is ignored by git. Use a throwaway wallet. See [`off-chain/.env.example`](off-chain/.env.example).
- **Local devnet.** `just demo` points `.env` at a local devnet. No key is needed in that mode.
