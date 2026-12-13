# AGENTS.md: coredano (YieldLoan)

YieldLoan is a peer-to-peer loan on Cardano: borrow a stablecoin against ADA, and the lender's interest is the collateral's staking rewards. There is no cash interest and no liquidation; a protocol-published price is read only when an offer is taken. Each side of a loan is a token. The source of truth is `spec/v1.md`.

## Components

`on-chain/` (Aiken validators; `build` writes `blueprint/plutus.json`) · `off-chain/` (TypeScript SDK on MeshJS: builders, codecs, deploy, faucet) · `backend/` (indexer and REST API) · `frontend/` (React app) · `devnet/` (Yaci DevKit) · `demo/` (devnet demo, Playwright end-to-end). Read the `AGENTS.md` of the component you work in.

## Rules

1. **Spec first.** Read the `spec/v1.md` section before changing a validator or transaction and update it in the same change. If code and spec disagree, flag it; don't pick one silently.
2. **Interfaces are a contract.** Shared shapes: `docs/v1/INTERFACES.md`; every rule id with its test files: `docs/v1/STATE_MACHINES.md`. To change a shape, change the doc first in its own commit, then every user.
3. **Stay in your directory** (INTERFACES.md section 0 says which stream owns what), so parallel branches merge cleanly. If you need another stream's work, code against its interface with an injected fake and move on.
4. **The blueprint and `.env` may be absent or blank:** degrade gracefully.
5. **Done means root `just check` is green.** Never weaken a lint rule, threshold or test to get there. Run the component's fast checks while working (`just -f <dir>/Justfile --list`), root `just check` once before you commit.
6. **Tests ship in the same commit:** a passing and a failing test for every rule, state and edge case you add or touch, a regression test for every bug fix, named after its rule id (`SM-*`, `NP-*`, `EC-*`, `UC*`).
7. **Commit small**, Conventional Commits, rule ids in the body.

## How to work

- **Bug fix:** reproduce, write the failing test named after its rule id, fix.
- **Feature:** spec and `STATE_MACHINES.md` rows first, then code and tests together.
- **Contract or transaction change** (`on-chain/`, `off-chain/src/yieldloan/tx/`): then `just deep` and the `interrogate` skill on the diff; each finding it keeps becomes a failing test.
- **UI change:** `just verify` against a devnet stack and look at the screenshots.
- **A mistake that happens twice** gets a check, not a sentence here: architecture, then a type, then a lint whose message names the fix, then a test. Show it failing once on the real mistake and add a row below.

## What enforces each rule

Each check's failure message names the fix. Fast ones run in `just check`; (deep) ones in `just deep`.

| Rule | Enforced by |
|---|---|
| Every rule id has its tests in each layer its row names | `scripts/check-rule-ids.mjs` |
| Standard Cardano attacks refused (`SEC-02`..`SEC-14`) | `on-chain/lib/yieldloan/tests/attacks.ak` |
| Acting on or transferring one position token never moves, burns, locks or re-mints another the wallet holds: other loans, the other side, several per UTxO (NP-20) | `on-chain/lib/yieldloan/tests/attacks.ak` (`np_20_*`), `off-chain/src/yieldloan/holdings.model.test.ts` (fast-check over token groupings, judged by the compiled scripts) |
| Every SDK-built transaction passes the compiled scripts; every SDK refusal is a real script rejection | `off-chain/src/yieldloan/validator.model.test.ts` |
| Value conserved, collateral reaches its rightful owner, one offer one loan, nothing stuck | Quint `off-chain/formal/yieldloan.qnt` (deep) |
| SDK rule math and every validator condition killed by a test | Stryker, `scripts/mutate-onchain.mjs` (deep) |
| Validator cost and size +5% at most, script 12 KiB at most; deployed hashes equal the build | `scripts/check-budgets.mjs`, `scripts/check-blueprint.mjs`, `scripts/check-deployments.mjs` |
| Our files and requests parse strictly; third-party responses tolerant with a reason | backend eslint, `backend/test/boundaries.test.ts` |
| Duplicated pure rules and who-may-act agree across SDK, backend and app | `docs/v1/vectors/*.json` + each component's `vectors.test.ts`, `frontend/src/lib/position.matrix.test.ts` |
| Every enabled button is a transaction SDK and validator accept at that instant, and vice versa | `frontend/src/lib/position.matrix.test.ts` |
| Component boundaries: frontend imports SDK types only, apps never import each other, no cycles, no test code in product code | `just arch` (dependency-cruiser) |
| Pages read holdings only through `usePortfolio`: a token this tab sent leaves the sender's pages at once, returns if the transfer drops (TX-7); with several tokens per wallet, one moves or acts alone (UC9) | frontend eslint `local/use-portfolio`, `frontend/src/screens/multitoken.test.tsx`, `backend/test/multitoken.test.ts` |
| Wallet figures never show coins a transaction of this tab already spent: they wait until the wallet lists its change (5 min cap); every wallet re-reads its coins on the pulse, so incoming payments show (TX-8) | `frontend/src/lib/wallet/funds.test.ts` (`behind`), `frontend/src/screens/multitoken.test.tsx` (TX-8) |
| No action can be signed while the wallet is short of any asset it needs or its balances are loading (FUNDS-1); buttons and the sheet name the asset and the gap | one `checkFunds` in `frontend/src/lib/wallet/needs.ts` (offer book, position buttons, Lend, Portfolio, sheet, `signFlow`); `TxApi.sign` takes a `FundsOk` only `checkFunds` makes, frontend eslint `local/use-funds-check` bans forging one (`frontend/src/lint.test.ts`); fast-check property `frontend/src/lib/wallet/needs.test.ts`, screens `frontend/src/app/funds.test.tsx` |
| Frontend: deadline math, dropdowns, dates, errors, effects, `lazy`, clipboard each live in one place | frontend eslint `local/*`, `frontend/src/lint.test.ts` |
| No dated breadcrumbs in comments; every `eslint-disable` carries ` -- <reason>` | eslint `yieldloan/*` (`scripts/eslint/yieldloan.js`) |
| Every dependency pinned exactly; the strict tsconfig flags in every package; every path an agent text names exists | `scripts/check-conventions.mjs` |
| Layout: sheets fit, label rows don't wrap | `frontend/src/styles.test.ts`, `just verify` |
| Every wallet profile (rich, ADA-only, tUSDC-only, dust, no collateral, many UTxOs, many positions, empty) x wallet behaviour (collateral missing/throws, sign refused/errors/hangs/account switch/locked, network switch) x submit outcome ends typed, with what to do, nothing signed without collateral, nothing submitted twice or after a refusal (WAL-LAB-1..4) | `frontend/src/lib/wallet/browserWalletLab.test.ts`, `frontend/src/lib/tx/flow.browserWalletLab.test.ts` (`just -f demo/Justfile wallet-lab`) |
| A wallet that switched account, changed network or locked during a transaction sends the sheet back to a blocked review that says what to do, never a Try again that must fail; every sheet failure from the wallet or the chain says what happened (WAL-LAB-5..7) | `frontend/src/app/tx.walletLab.test.tsx` |
| The funds check says yes only to a wallet the flow accepts, for every action and wallet profile (FUNDS-1 x wallet lab); collateral is required for all actions by type (`Need` has no opt-out) | `frontend/src/lib/wallet/needs.lab.test.ts`, `frontend/src/lib/wallet/needs.ts` |
| Odd user actions never break a page; wallet switches equal a fresh load; two takers get one loan | `just -f demo/Justfile monkey` (needs a stack) |
| Sheets are modal | `frontend/src/components/controls.test.tsx` |
| Never kill the devnet, restart or stop the shared demo, or use a bare `git stash` | PreToolUse hook `scripts/hooks/guard-bash.sh` (`scripts/guard-bash.test.mjs`) |

## Hard limits

The guard hook above blocks the devnet killers and bare `git stash`. Not enforced: use a running devnet only through its APIs with your own wallets, and bind only the ports INTERFACES.md section 8 gives your stream. Never commit secrets or a filled `.env` (gitleaks catches most).

## Cardano

Read `docs/CARDANO.md` first. Prefer the cardano-dev-skills references (paths in `docs/QUALITY.md`) and the installed types over memory. MeshJS is pinned at 2.0.1: when the wallet and the contract code share one provider object, `submit()` clears the wallet's UTxO cache.

Comments only for rule ids, API contracts, external quirks and suppression reasons; plain words in the UI.
