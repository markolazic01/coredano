# Stream 1f: demo

Branch `v1/demo`, cut from `v1/integration` at 7e9031a. Not merged; the coordinator merges.

## Done

| Commit | What |
|---|---|
| d694e53 | Seeding for v1. `src/scenarios.ts` holds 17 positions: offers for every end option (PayBack, KeepLending, Renewable), every risk label and custom payouts, plus positions in every state and phase: Active (before window, repay soon, renewing, notice given, keep lending, claimable, lender side sold), Ended with Proceeds, Nothing and Collateral, Offer at cycle 1 (reposted), and Closed. `src/story.ts` is a pure next-step planner (act, wait, done or stuck), property-tested against an executable spec 4.1 model (`src/model.ts`). `src/seed.ts` runs it idempotently. The price record is seeded, refreshed and moved by `src/price.ts` and `src/price-keeper.ts` (propose then apply). The day-to-minute mapping is in `src/clock.ts`. Side-by-side config is in `src/config.ts`. The SDK is bound at run time (`src/sdk.ts`) and REST shapes are guarded (`src/api.ts`). |
| 9fb73f2 | Playwright e2e: `e2e/uc1..uc9-*.spec.ts`, `edge.spec.ts`, `a11y.spec.ts`, 38 tests. Each side runs in its own browser context, and UC9 transfers both the lender and the borrower token to a Buyer who then acts. The UI contract is in `e2e/ui.ts`. `scripts/up.sh` and `down.sh` were rewritten to support DEMO_* env, attach mode and dry run; up.sh and down.sh are tested for real against a fake devnet and a fake `yaci-devkit`. |
| e878f14 | README rewritten for v1: five lines, mermaid diagrams, flows UC1 to UC10, on-chain vs app, libraries used and rejected, generated deployments table, limitations. DEMO.md rewritten; its scenarios table is generated from the catalogue. Adds `quick-offer` and updates `demo/AGENTS.md`. |

## Running next to the live demo

`just -f demo/Justfile side` (and `side-down`, `e2e-side`, `price <usd>`, `report` on 5332) uses `DEMO_PROFILE=side`:

- Backend 5330 and frontend 5331, wallet namespace `yieldloan-side`, run dir `demo/.run-side`.
- Deployment: `deployments/devnet.json` by default, so it reads the live demo's scripts and does not redeploy. `DEMO_DEPLOYMENT=<path>` uses another file.
- It attaches to the devnet on 8080 and never starts, stops or restarts one (DM-UP-02, DM-DOWN-01).
- It never writes the root `.env`.
- Every value can be overridden with `DEMO_*` env vars. The side profile refuses ports outside 5300 to 5399 and the main wallet namespace (DM-CFG-01..04).

## Tests added

There are 91 unit tests (node:test via tsx), and every DM rule has a passing and a failing test:

| File | Count |
|---|---|
| api | 7 |
| chain | 4 |
| checks | 4 |
| clock | 10 |
| config | 8 |
| deployments | 6 |
| docs | 4 |
| env | 5 |
| plan | 3 |
| price | 10 |
| scenarios | 7 |
| sdk | 2 |
| story | 9 |
| up/down | 6 |
| wallets | 6 |

Rule ids: DM-API-01..04, DM-CFG-01..04, DM-CHK-01..02, DM-CHN-01..02, DM-CLK-01..05, DM-DEP-01..02, DM-DOC-01..02, DM-DOWN-01, DM-ENV-01..03, DM-FND-01..02, DM-PRC-01..04, DM-SCN-01..04, DM-SDK-01, DM-STY-01..04, DM-UP-01..03, DM-WAL-01..04.

DM-STY-04 was mutation-checked: letting Repay act before its window makes the property test fail.

There are 38 Playwright tests (listed with `npx playwright test --list`):

| Spec | Tests |
|---|---|
| UC1 | 5 |
| UC2 | 2 |
| UC3 | 4 |
| UC4 | 3 |
| UC5 | 2 |
| UC6 | 3 |
| UC7 | 3 |
| UC8 | 4 |
| UC9 | 2 |
| Edge (EC-01, 03, 06, 07, 13) | 5 |
| axe | 5 |

## `just -f demo/Justfile check` (tail, from the worktree)

```
ℹ tests 91
ℹ suites 19
ℹ pass 91
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
npx tsx src/deployments.ts --check
npx tsx src/docs.ts --check
npm audit --omit=dev --audit-level=high
found 0 vulnerabilities
```

gitleaks finds no leaks. semgrep (p/typescript, p/secrets, p/nodejsscan) finds nothing on `demo/`; the stage 1 `Math.random` finding left with `e2e/helpers.ts`.

## Root `just check`

Exit 1, and the failure is not from this stream. `demo` was not reached because the gate stops at the first red component.

- on-chain: green.
- off-chain: red, the same 18 failures as the integration base. Stream 1c is replacing the stage 1 builders against the v1 stub validators (`buildCancelOffer` hits INVALID_RETURN_VALUE).
- gitleaks and semgrep pass when run on their own (above).

```
 Test Files  2 failed | 8 passed (10)
      Tests  18 failed | 136 passed (154)
error: recipe `check` failed on line 16 with exit code 1
```

## Blocked

- **Running the e2e and the seeding end to end.** Neither the v1 SDK builders nor the v1 backend or frontend exist on `v1/integration` yet (the validators are stubs). So:
  - `seed.ts` stops with "the v1 SDK is not built or lacks …" (DM-SDK-01).
  - The e2e needs the screens named in `e2e/ui.ts`.
  - Everything is written against INTERFACES.md sections 3, 4 and 6 and the spec 7 copy. It needs a run once streams 1a to 1e land.
- **EC-13 (pause) in e2e** is `test.fixme` until IR-3 lands.

## Deviations

- The e2e is not part of `just check`, as in stage 1: it needs a running devnet and is about 15 minutes of real time.
- The price tests (UC5 re-pricing, EC-01 stale) run only in the side profile, where the demo's price keeper owns the price record. In the main profile the backend price job owns it, so they are skipped there rather than racing it.
- Devnet `min_term` is 2 minutes, so the "claimable" and "ended" scenarios use 2-minute terms. The presets stay at 30, 90 and 180 minutes.

## Interface requests

- **IR-1, backend and SDK deploy.**
  - Honour `DEPLOYMENT_FILE`, a path that overrides `deployments/<network>.json`, so a side demo has its own deployment.
  - Let process env win over the root `.env`, as the dotenv default does.
  - Until this lands, `up.sh` copies `deployments/devnet.json` to `DEMO_DEPLOYMENT` after a deploy, so a custom `DEMO_DEPLOYMENT` works only for the demo's own tools.
- **IR-2, frontend.** The UI contract in `demo/e2e/ui.ts`:
  - Accessible names: "Post offer", "Borrow", "Repay", "Claim", "Close position", "Give notice", "Change payouts", "Change pool", "Change vote", "Withdraw rewards", "Transfer". Also the radiogroups "Term", "Collateral" and "At the end", the textboxes "Amount", "Send rewards to", "Send repayments to" and "Send to address", and the comboboxes "Vote (DRep)" and "Stake pool".
  - Regions "Lender side" and "Borrower side" on `/positions/:id`.
  - `data-position-id` on cards.
  - Confirm sheets as `role=dialog`.
  - The done headings and error copy of spec 7 and INTERFACES 3.5.
  - The demo wallet picker reads `VITE_DEMO_WALLETS`.
- **IR-3, SDK.** Settings propose/apply builders (or a `buildSetPaused`), for the EC-13 e2e.
- **IR-4, backend.**
  - `GET /api/pools` (the seeding delegates to its first pool).
  - `GET /api/positions?state=closed`.
  - `StakeDetail.withdrawals` with the treasury amount.
  - `PRICE_UPDATER=off` disables the price job, and `PRICE_FIXED_USD` publishes a fixed value.
  - `BACKEND_DATA_DIR` sets where the SQLite file lives.

- **Fix round (12 Dec, integration):** IR-3 is implemented in the SDK (`buildProposeSettings` / `buildApplySettings`). EC-13 still does not run in e2e: pausing the one Settings every spec shares would fail the specs beside it, so it runs on its own deployment in dn/flows and the `test.fixme` is replaced by a pointer. IR-2 changed with the owner UI decisions: no "Change pool" / "Change vote" names, no "Vote (DRep)" / "Stake pool" comboboxes; the end-of-term radiogroup is "At the end of the term" with 'Pay back' / 'Keep lending' / 'Auto-renew' and one `data-testid="end-hint"` line.
