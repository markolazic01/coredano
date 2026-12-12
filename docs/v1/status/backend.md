# Status: backend (stream 1d)

Branch `v1/backend` (from `v1/integration` 7e9031a). Not merged. `just -f backend/Justfile check` is green.

## What is done

| Area | Files | What it does |
|---|---|---|
| Domain and rules | `src/domain.ts`, `src/rules.ts`, `src/transitions.ts`, `src/deployment.ts` | The INTERFACES 2 and 3.1 types. It also holds the rules a view needs: phase, repay window, claim date, renewal and notice, collateral, and the actions for each role. The transition classifier gives each pair of datums an event name. |
| Chain reads | `src/chain/blockfrost.ts`, `src/chain/types.ts` | It reads transaction inputs and outputs, the UTxOs that hold a unit, token holders, stake accounts, rewards, withdrawals, pool and vote changes, and pools. It works with Blockfrost and with Yaci Store; the shapes were checked against the running devnet with read-only GETs. |
| Indexer | `src/indexer.ts`, `src/store.ts` | It finds positions by their state token and walks their history backward and forward. It records events, borrower tokens per cycle, and holders. It takes a snapshot of Settings and of the price record. It handles forks, resets and redeploys. |
| Stake accounts | `src/stake-sync.ts` | For each position it stores the balance, pool, DRep, rewards per epoch, and withdrawals with their tagged treasury share. It also emits `withdrawn`, `pool` and `vote` events. |
| Token holders | `src/holders.ts` | It follows plain transfers of either side's token and records each one as a `transferred` event (UC9). |
| REST API | `src/routes/positions.ts`, `src/views.ts`, `src/risk.ts` | Every route in INTERFACES 4.2 is answered from SQLite. Offers carry risk labels from `docs/v1/backtest/risk.json`. |
| Price updater | `src/price/{record,sources,updater}.ts`, `src/wallets.ts` | It takes the median of at least 2 sources (coingecko, binance, kraken). It proposes a new record when the price moves more than 0.5% or after 5 minutes, then applies it at `next_apply`. The devnet uses a fixed price that can be switched. |
| Keeper | `src/keeper.ts` | It is optional (`KEEPER_ENABLED`). It withdraws rewards for positions with `rewards_to = Some` once the balance is at least `KEEPER_MIN_LOVELACE`. |
| SDK seam | `src/sdk.ts` | It loads `decodePosition`, `decodeSettings` and `faucet`. `connect` wraps the node entry's `createProvider` and `walletFrom` together with the builders in 3.4. |

### How the pieces fit

```mermaid
flowchart LR
  subgraph chain[Chain: Blockfrost or Yaci /api/v1]
    U[loan script UTxOs]:::c
    T[txs + utxos]:::c
    A[stake accounts]:::c
    H[asset holders]:::c
  end
  subgraph backend
    I[Indexer.syncOnce<br/>every POLL_INTERVAL_MS]
    S[StakeSync]
    HS[HolderSync]
    PU[PriceUpdater]
    K[Keeper]
    DB[(SQLite<br/>positions, events,<br/>borrower_tokens, holders,<br/>stake_*, withdrawals,<br/>snapshots)]
    API[Hono REST API]
  end
  SDK[[off-chain SDK<br/>decodePosition, decodeSettings,<br/>builders, wallet]]
  U --> I
  T --> I
  I -->|afterSync changed ids| HS
  I -->|afterSync changed ids| S
  A --> S
  H --> HS
  I --> DB
  S --> DB
  HS --> DB
  DB --> API
  DB -->|price snapshot| PU
  PU -->|propose / apply| SDK
  DB -->|rewards_to = Some, balance| K
  K -->|buildWithdrawRewards| SDK
  SDK -.decode.-> I
  classDef c fill:#eef
```

No request ever calls the chain. Every route reads SQLite.

### One indexer pass (`syncOnce`)

```mermaid
sequenceDiagram
  participant I as Indexer
  participant C as ChainReader
  participant DB as Store
  I->>DB: bindDeployment(scriptHash@deployedAt)  (new: clear, resets+1)
  I->>C: tip()
  alt tip unchanged
    I-->>I: idle
  end
  I->>DB: last stored block
  I->>C: blockAt(height) back to a common block (fork: rollbackAfter)
  I->>C: scriptStakes(cursor)  (Yaci: base addresses of loans)
  loop until tip stable (max 3)
    I->>C: scriptUtxos, utxosWith(settings), utxosWith(price), tip()
  end
  I->>I: decodeAll: SDK decode + exactly one state token of this deployment
  loop each live position not at its stored UTxO
    I->>C: txUtxos(tx) back through inputs (max 30 hops) to the stored UTxO or the Create
  end
  loop each stored open position no longer live
    I->>C: spentBy(utxo), txUtxos(spender) forward until live again or Close
  end
  I->>DB: one transaction: events, borrower tokens, holders, positions, Settings, price, block
  I-->>I: afterSync(changed) -> holders, stake accounts
```

### Events from datum pairs (what the indexer shows)

```mermaid
stateDiagram-v2
  [*] --> Offer: created (Create)
  Offer --> Offer: payouts (SetPayouts)
  Offer --> Active: taken (Take, same cycle)
  Offer --> [*]: closed (Close, outcome cancelled)
  Active --> Active: notice (due None to Some)
  Active --> Active: payouts
  Active --> Offer: reposted (Repay, KeepLending, cycle+1)
  Active --> Ended: repaid (holds Proceeds, or Nothing before due+grace)
  Active --> Ended: claimed (holds Collateral, or Nothing from due+grace)
  Ended --> Ended: payouts
  Ended --> [*]: closed (outcome repaid or defaulted)
```

Any other pair gives no event. This covers Active to closed, Ended back to life, a repost that skips a cycle, and an ending with no due date. Stake accounts add `withdrawn`, `pool` and `vote` events. Holders add `transferred`. A delegation carried by a position transaction does not become a second event.

### Price updater decision (every `min(30 s, PRICE_REFRESH_MS)`)

```mermaid
flowchart TD
  A[run] --> B{enabled and signer?}
  B -- no --> OFF[status off]
  B -- yes --> F{own tx in flight,<br/>record unchanged, < 120 s?}
  F -- yes --> W0[none: in-flight]
  F -- no --> Q[quote: fixed price or median of >= 2 sources]
  Q -- < 2 sources --> ERR[status error, nothing sent]
  Q --> R{record on chain?}
  R -- no --> N0[none: no-record]
  R -- yes --> P{pending next?}
  P -- yes --> AP{now >= next_apply?}
  AP -- yes --> APPLY[buildApplyPrice]
  AP -- no --> WAIT[wait]
  P -- no --> M{moved > PRICE_MOVE_BPS?}
  M -- yes --> PROP[buildProposePrice reason moved]
  M -- no --> AGE{age >= PRICE_REFRESH_MS?}
  AGE -- yes --> PROP2[buildProposePrice reason refresh]
  AGE -- no --> FRESH[none: fresh]
```

The devnet switch has two parts. `PRICE_FIXED_USD` gives the starting price. Writing a number to `${BACKEND_DATA_DIR}/price-fixed-usd` changes it without a restart, so a demo can move the price.

## Endpoints and their tests (`test/api.test.ts`, strict schemas in `test/contract.ts`)

| Route | Answers | Errors | Tests |
|---|---|---|---|
| `GET /api/config` | deployment, live Settings (or null), presets, risk table, staking rate, epoch length, explorer | 503 `not_deployed` | 3 |
| `GET /api/price` | record, age, `fresh` (≤ max age, not future-dated), pending proposal | 503 `price_unavailable` | 4 |
| `GET /api/offers` | waiting offers only, with risk, `estYieldPct` and `quote` (null when the price is stale or out of bounds); filters `ratio`, `termDays`, `end`, `minAmount`, `maxAmount` | 400, 503 | 19 |
| `GET /api/positions` | newest first; `state` filter; `limit` 1..100; `cursor` | 400 | 9 |
| `GET /api/positions/:id` | view and events: phase, dates, renewal, holders, actions per role, outcome | 400, 404 | 7 |
| `GET /api/positions/:id/stake` | summary, perEpoch, withdrawals with treasury share, firstRewardEpoch | 404 | 3 |
| `GET /api/portfolio?address=` (up to 20) | tokens held, matched by payment credential, with `cycle` and `current` | 400 | 7 |
| `GET /api/pools`, `GET /api/stats` | indexed pools, totals | none | 3 |
| `GET /api/health` | adds `priceUpdater {state, lastRunAt, lastError}`; `tip.time` is in ms | none | `app.test.ts` |

## Use cases and where they are tested

| UC | Indexer (`indexer.test.ts`) | API |
|---|---|---|
| UC1 lend | Create gives an Offer, `created`, and the lender holder | offers list |
| UC2 borrow | Take gives Active, `taken`, the cycle-0 borrower token and its holder | quote, `take` action, pause |
| UC3 repay | n/a | repay window and actions |
| UC4 repay, PayBack | Ended(Proceeds), `repaid`, borrower token burned | outcome |
| UC5 repay, KeepLending | `reposted` to cycle 1, then a new Take mints the cycle-1 token | n/a |
| UC6 renewable | `notice` with due | renewal and noticeBy |
| UC7 default | `claimed` (Collateral, or Nothing at due+grace); orphaned borrower token still followed | outcome defaulted |
| UC8 close | `closed`, row kept with its last state | outcome cancelled |
| UC9 transfer | holders moved by position txs; `holders.test.ts` covers plain transfers | portfolio `current` |

The indexer also covers these cases:
- history missed between polls (back walk and forward walk);
- a spender the indexer cannot see yet (lag);
- the 30-hop cap;
- undecodable states;
- forged UTxOs: no state token, two state tokens, or a foreign policy;
- an SDK that throws;
- Settings and price snapshots, including ambiguous ones;
- forks and closes that were rolled back;
- a reset devnet and a new deployment;
- a tip that moves during the read;
- discovery on Yaci by address.

## Tests

Totals:
- 427 tests in 26 files, all passing.
- Coverage: 98.8% lines and 92.1% branches. The gate is 80% lines.
- 22 test files were added or rewritten.

New test files:

| File | Tests |
|---|---|
| `rules.test.ts` | 33 (fast-check) |
| `transitions.test.ts` | 20 |
| `indexer.test.ts` | 36 |
| `plutus-data.test.ts` | 36 |
| `price-record.test.ts` | 15 |
| `blockfrost-v1.test.ts` | 19 |
| `stake-sync.test.ts` | 11 |
| `holders.test.ts` | 8 |
| `api.test.ts` | 55 |
| `price-updater.test.ts` | 19 |
| `keeper.test.ts` | 5 |
| `wallets.test.ts` | 9 |

Stage-1 suites adapted to v1:
- `states.test.ts`
- `config.test.ts`
- `loaders.test.ts`
- `app.test.ts`
- `market.test.ts`
- `perf.test.ts`
- `chain-proxy.test.ts`
- `indexer-status.test.ts`

Test names carry the rule ids: SM-, NP-, EC-, UC, IDX-, JOB-.

Tail of `just -f backend/Justfile check`:

```
 Test Files  26 passed (26)
      Tests  427 passed (427)
All files          |    98.8 |    92.11 |    98.6 |    98.8 |
...
npm audit --omit=dev --audit-level=high
found 0 vulnerabilities
```

I also ran a smoke test on port 5310 against the running devnet. I started no devnet and used no wallet. The results:
- `/api/health` answers.
- `/api/config` answers 503 `not_deployed`, because the worktree has no v1 deployment yet.
- Bad queries answer 400.
- The live stake-account, rewards, withdrawals, vote-history and pool reads parse the real Yaci shapes.

## Deviations and decisions (flag if wrong)

1. **The rules are in the backend.** Phase, actions and collateral live in `src/rules.ts` and follow the spec. They do not come from the SDK, which had no commits when I started. When the SDK lands, a contract test should check that the two give the same answers on shared vectors.
2. **The price updater runs in the backend.** It uses the 3.4 builders (`buildProposePrice` and `buildApplyPrice`) with its own decision logic. INTERFACES 3.6 says "the backend runs `updatePriceOnce`". I did it this way so the devnet's switchable fixed price and the health status sit in one process. The rule is the same (0.5% move or 5-minute age), and so is the transaction.
3. **Repaid or claimed with `holds = Nothing`.** These are told apart by block time against `due + grace`. A Repay must be valid before that point and a claim from it.
4. **`registered`.** Yaci does not report it, so it falls back to whether the position exists (SM-C05, SM-X03).
5. **`outcome`.** A position closed from an Offer is `"cancelled"`.
6. **Pool events on Yaci.** Yaci has no `/accounts/{stake}/delegations`, so on the devnet a pool change made outside a position transaction does not produce a `pool` event. Blockfrost has the route.
7. **Zero withdrawals.** A Close of an empty account produces a 0-lovelace withdrawal. It is neither stored nor an event.
8. **`/api/rewards` is removed.** Rewards are now per position, at `/api/positions/:id/stake`.
9. **Millisecond times.** `IndexerReport.lastSyncAt` and health `tip.time` are now numbers in ms, like the rest of v1. `ada-price` and `staking-yield` are unchanged from stage 1.
10. **`estYieldPct`.** It follows INTERFACES literally: `stakingRateEstimatePct x ratioBps / 10000`, with no 10% treasury deduction.
11. **Pre-existing flaky test.** The `jobs retry schedule (JOB-1)` test in `states.test.ts` failed once out of about 10 runs when the machine load was above 20. It is a timing test from stage 1 and I left it unchanged.

## Interface requests

1. **SDK node entry (3.6).** Please keep `createProvider(env)` and `walletFrom(words, provider)`, as in stage 1. The backend builds its price-signer and keeper wallets with them. Without them `connect` is null, and the updater and keeper stay off (health shows `off`). If they will not exist, please add a node helper `walletSession(ctx, mnemonic)` that returns an address, a key hash and `signSubmit(cbor)`.
2. **`decodeSettings(utxo, deployment)`.** Please confirm it returns the v1 `ProtocolSettings` of 3.1, including `paused`, `maxPriceAgeMs`, `minPrice` and `maxPrice`. The API uses these for Take availability and price freshness, and falls back to `deployment.params`.
3. **`estYieldPct`.** Should it subtract `treasuryShareBps`, that is, multiply by 0.9 on the devnet? Today it does not.
4. **`updatePriceOnce`.** If the SDK ships it, should the backend call it instead of its own `decide`? To do that it would need a fixed-price option, `{ fixedUsd }`, for the devnet switch.

- **Fix round (12 Dec, integration), additive:** `GET /api/chain/tx-status/:hash` answers `200 { "confirmed": boolean }` (400 on a bad hash, 503 without a chain, 502 `chain_error`), so the app polls a pending transaction without a browser 404 (QA-5). The `/api/chain/*` proxy keeps Blockfrost's 404 for the SDK. `StakeDetail.earnedLovelace` is at least `withdrawable + withdrawn` (QA-4).

- **Test funds (13 Dec, `v1/faucet`):** `GET /api/faucet[?address=]` and `POST /api/faucet { address, asset }` (`src/faucet/`, `src/routes/faucet.ts`), shapes in INTERFACES.md 4.2. Sends through the SDK's `openFaucet` only (`FAUCET_MNEMONIC`); the backend no longer needs `DEPLOYER_MNEMONIC`. Limits in SQLite (`faucet-<network>.sqlite`). Tests `test/faucet.test.ts` (FAU-NET, FAU-ADDR, FAU-RATE, FAU-1); devnet test `test-devnet/faucet.devnet.test.ts` (`just devnet-faucet`). `just check` green: 459 tests.
