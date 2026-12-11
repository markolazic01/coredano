# YieldLoan demo runbook

## Prerequisites

- macOS arm64 or Linux x64, Node 24+, `just`, `aiken`
- Yaci DevKit: `npm install -g @bloxbean/yaci-devkit`
- Free ports: 8080 and 10000 (devnet), 8787 (backend), 5173 (frontend)
- Internet on the first run: the backend fetches the ADA price once, then caches it on disk.

## One command

```bash
just demo        # about 3 minutes; ends by printing http://localhost:5173
just demo fresh  # restart the devnet this demo started, from a clean chain
just demo-down   # stops what `just demo` started (a reused devnet keeps running)
```

A healthy devnet already on 8080 is reused, and setup skips what is already done (funds, tUSDC, delegation, offers), so a rerun keeps live loans. Anything else on 8080, 8787 or 5173 stops the demo with a message.

`just demo` does the following:

1. Starts a Yaci devnet with 60-second epochs.
2. Deploys YieldLoan (Settings, tUSDC, reference script).
3. Funds four deterministic demo wallets: Borrower and Lenders A, B and C.
4. Registers the lenders' stake keys and delegates them to the devnet pool.
5. Seeds offers: Lender A at a 30% loan size, B 40% and C 50%, each with terms of 2 min, 5 min, 30 min, 30 days and 365 days. A rerun reuses a healthy devnet and skips the steps already done.
6. Starts the backend and the frontend.

Logs are in `demo/.run/`.

## What to click

1. Click **Connect wallet** and pick **Borrower (demo)**.
2. **Borrow**: in **All offers**, click **Borrow** on a 2-minute row, then the sheet's **Borrow … tUSDC** button. The sheet says done once the loan is indexed.
3. **Portfolio**: after a minute the loan moves to **Needs action** with **Repay …**. Click it and confirm.
4. To show a default, borrow again and don't repay. Three minutes later, connect **Lender C (demo)** (or the lender whose offer you took). On **Portfolio**, click **Claim … ADA**.
5. **Lend**: post an offer (switch on **Demo terms** for 5 or 30 minutes). The lender's rewards are at `GET /api/rewards?stake=<stake address>`. The collateral sits at the script under the lender's stake key, so its rewards go to the lender, not the borrower.

The end-to-end test runs these flows headless, with 5-minute offers it posts itself, plus an axe scan of every screen. It takes about 12 minutes:

```bash
just e2e         # needs a running `just demo`
```

Devnet rewards are much larger than on a real network, because a single pool takes all of the devnet's reserve. The demo shows that rewards reach the lender, not how big they are. Yaci serves no pool history, so the lender APR column shows "—" on the devnet.

## Switching to preprod

Set these keys in the root `.env`:

| Key                                   | Value                                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `CARDANO_NETWORK`, `VITE_NETWORK`     | `preprod`                                                                                       |
| `INDEXER_URL`                         | a Blockfrost-compatible URL; blank means Blockfrost preprod when `BLOCKFROST_PROJECT_ID` is set |
| `BLOCKFROST_PROJECT_ID`               | your key, sent as a header by the backend and deploy (the browser reads through `/api/chain`)   |
| `VITE_BACKEND_URL`, `FRONTEND_ORIGIN` | where the backend and the frontend are served                                                   |
| `VITE_DEMO_WALLETS`                   | delete it (a preprod build never includes demo wallets)                                         |

Then run the following:

```bash
just -f off-chain/Justfile keygen          # once; fund the printed deployer with preprod tADA
just -f off-chain/Justfile deploy preprod  # writes deployments/preprod.json (commit it)
just -f backend/Justfile dev
just -f frontend/Justfile dev              # use a CIP-30 wallet (Eternl, Lace) on preprod
```
