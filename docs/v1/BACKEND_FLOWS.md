# Backend flows

How the backend pieces fit, one indexer pass, the events the indexer derives from datum pairs, and the price updater. Code: `backend/src/` (time rules in `rules.ts`, event naming in `transitions.ts`).

## How the pieces fit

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

## One indexer pass (`syncOnce`)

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

## Events from datum pairs (what the indexer shows)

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

## Price updater decision (every `min(30 s, PRICE_REFRESH_MS)`)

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
