# Stream sdk: status

Branch `v1/sdk` (from `v1/integration` 7e9031a). Owns `off-chain/` only.

## Done

| Item | Where | Rules |
|---|---|---|
| v1 types (INTERFACES.md section 2, 3) | `src/yieldloan/types.ts` | — |
| Codecs for every datum and redeemer (PositionDatum, LoanTerms, LoanClock, Holding, Settings v1, PriceRecord, ContractsLibrary SettingsDatum, Spend/Mint/Stake actions, payout and treasury tags) with Aiken vectors | `codec.ts`, `data.ts`, `codec.test.ts` | SM-G04, SM-G06, SM-ST02 |
| Position ids, token names (00/01/02), borrower name per cycle | `ids.ts` | SM-G06 |
| Stake template (sentinel cut, self-checked against MeshJS), per-position stake script, position addresses, loan script | `scripts.ts`, `scripts.test.ts` | SM-C05, SM-G06 |
| Chain reads: Settings and price by NFT, authentic `decodePosition`, stake account, devnet clock and 3k/f horizon from genesis | `chain.ts`, `chain.test.ts` | — |
| Pure helpers: `phaseOf`, `availableActions`, `renewalOf`, `noticeDue`, `errorCopy` for every code, collateral and fee maths, validity ranges, network presets (section 6) | `time.ts`, `actions.ts`, `errors.ts`, `money.ts`, `validity.ts`, `presets.ts`, `helpers.test.ts` | SM-G07, EC-06 |
| Builders for every action of 4.1 and 4.2: Create, Take, Repay, ClaimDefault, GiveNotice, SetPayouts, Close, WithdrawRewards, DelegatePool, DelegateVote, Transfer, ProposePrice, ApplyPrice | `tx/*.ts` | all SM-C/T/R/D/N/P/X/S |
| Price propose / apply with the admin withdraw-zero (`@contracts-library/meshjs` 0.2.0 for redeemers and proposal timing) | `tx/price.ts` | SM-PR01, SM-PR02 |
| Price updater: median of >= 2 sources, 0.5 % move or 5-min refresh, apply at `next_apply` | `updater.ts` (pure), `src/deploy/price.ts` (I/O), `cli.ts price` | SM-PR04 |
| Deploy for devnet / preview / preprod (admin → tUSDC → price → Settings → stake template → loan reference script), writes `deployments/<network>.json`; blueprint swappable with `YIELDLOAN_BLUEPRINT` | `src/deploy/deploy.ts`, `scripts.ts`, `env.ts`, `cli.ts` | SM-ST03 |
| Faucet (tUSDC + lovelace, devnet self-funding) | `src/deploy/faucet.ts` | — |
| Model-based lifecycle tests: in-memory ledger (`test/chain.ts`), executable mirror of the validator rules (`test/check.ts`), scenario runner (`test/scenario.ts`); one passing and one failing test per row | `flows.model.test.ts` (UC1-UC10), `lifecycle.model.test.ts`, `stake.model.test.ts` | below |
| Devnet flows `dn/flows` (UC1-UC4, UC8, UC10) through the SDK, deploying the blueprint named by `YIELDLOAN_BLUEPRINT` | `test/v1/flows.integration.test.ts` | see "Devnet" |

### Rows covered in `sdk/model` and `sdk/stake` (pass + fail each, test names start with the id)

SM-C01..C05, SM-T01..T09, SM-R01..R08, SM-D01..D04, SM-N01..N03, SM-P01..P03, SM-X01..X04, SM-G01, SM-G05, SM-G07, SM-PR01, SM-PR02, SM-PR04, SM-ST03, SM-S01..S09, NP-01..NP-19, EC-01..EC-13, UC1..UC10. `sdk/codec`: SM-G04, SM-G06 (plus SM-ST02 bounds). SM-T09, SM-R08, SM-X04, SM-G05 are positive-only rows (spec says so). Random walk: builders agree with the clock model at any time around `due` (fast-check).

### Bug found by the tests

SM-P02 caught that the reserve was sized for the payouts at Create; after SetPayouts sets two base addresses the Ended(Proceeds) output needed more min-ADA than the fixed reserve. The reserve is now sized for both payouts set to a base address.

## Check

DEVNET_PLACEHOLDER

```
CHECK_PLACEHOLDER
```

## Deviations and notes

- **Stub blueprint.** Until the on-chain streams land, unit tests use the stub blueprint with `evaluator: null` (declared budgets) and the rule mirror `test/check.ts` stands in for the validators. The devnet run used a permissive build of the same signatures (bodies `True`, built in a scratch copy of `on-chain/`, never committed) to check what the ledger enforces. Swap: `YIELDLOAN_BLUEPRINT=<path>` or the default `blueprint/plutus.json` once the real validators are built; `dn/neg` needs the real validators and is not written yet.
- `TxBuilder` (MeshJS 2.0.1 parts API) supports `stakeAndVoteDelegation` natively, so the trial's hand-pushed certificate is not needed; no builder emits the combined certificate (Create registers + delegates the pool; Take delegates the vote), SM-S05 is covered in the mirror.
- The devnet horizon is 3k/f = 30 s (k = 10, f = 1), so devnet ranges are at most 20 s wide and the submit margin is 10 s. Preview/preprod use 3k/f of their genesis (7.2 h / 36 h) minus a third.
- `ProposePrice` stays valid 90 s (`PROPOSE_TTL_MS`) so `next_apply` (>= its upper bound) comes soon.
- The treasury output is at least the min-ADA of a tagged output (~1.02 ADA), not a flat 1 ADA: a 1 ADA output with a 28-byte tag is below min-ADA (EC-08).
- Removed the `bundle-blueprint` npm hooks: `scripts/bundle-blueprint.mjs` never existed, so `npm test` / `npm run build` failed.

## Interface requests (additive; coded against the frozen shapes)

1. `Deployment.price.referenceScript?` and `Deployment.settings.referenceScript?` (UtxoRef): propose/apply spend the price (and Settings) instance, which needs its script; deploy publishes them as reference scripts.
2. `BuiltTx.built` (MeshJS `BuiltTx`) next to `cbor`, for callers that inspect outputs/labels (tests, backend). Optional for consumers.
3. `Ctx.networkConfig?` and `Ctx.horizonMs?`: a caller that already knows the devnet clock / horizon skips the genesis read (tests, backend).
4. `loanScript(deployment)` returns `cbor: null` without a blueprint (builders use the reference script; only deploy and tests have the blueprint).
5. `buildTransfer` takes an optional `positionId` (a borrower token's name cannot be inverted to the id).
6. `Position.reserveLovelace` is 0 for `Ended { Collateral }`: the datum does not record the collateral, so the reserve is not knowable from the UTxO. Proposal: either accept, or add the reserve to `Ended`.
7. `buildTake` takes optional `principalTo` / `borrowerTokenTo`, `buildRepay` optional `collateralTo`, `buildClose` optional `to` (SM-T09, SM-R08, SM-X04 allow any address).
8. Exports added: `pickCollateral`, `rewardAddressOf`, `NETWORK_PARAMS`, `settingsFromParams`, `priceDecision`, `medianUsd`, `recordFromUsd`; node: `fetchAdaUsd`, `updatePriceOnce`, `loadBlueprint`, `blueprintPath`, `confirmed`, `TUSDC`.
9. Env keys for deploy / updater (documented for `.env.example`, which `off-chain/` does not own): `PRICE_SIGNER_MNEMONIC`, `PRICE_FIXED_USD`, `PRICE_SOURCES`, `ADMIN_MEMBERS`, `ADMIN_THRESHOLD`, `YIELDLOAN_BLUEPRINT`.
