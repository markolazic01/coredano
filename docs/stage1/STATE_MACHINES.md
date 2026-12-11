# State machines

One section per machine: a diagram, then state → what the user (or caller) sees → exits. It describes the code on `s1/v2`. Known gaps carry their id from the state review (`docs/stage1/status/review.md`, "State-machine gaps"); "open" means not fixed yet.

Contents: [Position on-chain](#1-position-on-chain) · [SDK builders](#2-sdk-builders) · [Indexer](#3-indexer) · [Position as indexed](#4-position-as-indexed) · [Price cache](#5-price-cache) · [Faucet](#6-faucet) · [Submit and chain proxy](#7-submit-and-chain-proxy) · [Demo lifecycle](#8-demo-lifecycle) · [Wallet](#9-wallet) · [Per-query data](#10-per-query-data) · [Transaction flow](#11-transaction-flow) · [Borrow form](#12-borrow-form) · [Lend form](#13-lend-form) · [Loan row actions](#14-loan-row-actions) · [Routing](#15-routing)

## 1. Position on-chain

Validator `yieldloan` (`on-chain/validators/`, spec/yieldloan.md). Settings bounds (`off-chain/src/deploy/deploy.ts`): preprod terms 14 d to 365 d with a 7 d repay window and 3 d grace; devnet terms 2 min to 365 d with 1 min window and grace. Both keep `repay_window < min_duration`, so a loan always opens before its repay window (tested in `settings.test.ts`; the validator itself does not check it, LC-06 open).

```mermaid
stateDiagram-v2
  [*] --> OfferOpen: MintPosition (not paused)
  OfferOpen --> OfferExpired: t >= expires_at
  OfferOpen --> Cancelled: CancelOffer
  OfferExpired --> Cancelled: CancelOffer
  OfferOpen --> BeforeWindow: AcceptOffer (upper <= expires_at)
  BeforeWindow --> RepayWindow: t >= repay_from
  RepayWindow --> Claimable: t >= default_from
  RepayWindow --> Repaid: Repay
  Claimable --> Defaulted: ClaimDefault
  Cancelled --> [*]
  Repaid --> [*]
  Defaulted --> [*]
```

| State | User sees | Exits |
|---|---|---|
| Offer open | offer on Market and in the lender's My loans | accept (borrower), cancel (lender), time → expired |
| Offer expired | lender's My loans only, with Cancel | cancel only |
| Active, before window | My loans: dates, no action | time → repay window |
| Active, repay window | borrower: Repay | repay; time → claimable |
| Active, claimable | lender: Claim ADA | claim |
| Cancelled / Repaid / Defaulted | history (NFT burned) | none |

Exact instants: at `repay_from` Repay is allowed; at `default_from` Repay fails and ClaimDefault passes (no gap, no overlap). Pause blocks only MintPosition and AcceptOffer. Open: an offer can be minted already expired (LC-14); Settings ranges are not validated on-chain (LC-06).

## 2. SDK builders

`off-chain/src/yieldloan/tx.ts`, `validity.ts`. Each `build*` reads Settings and the position, checks the guards, and returns unsigned CBOR or throws `YieldLoanError`.

```mermaid
stateDiagram-v2
  [*] --> Read: build*()
  Read --> Rejected: paused / fee > max / outside window / wrong kind / term out of bounds
  Read --> Built: guards pass
  Read --> BuiltStale: ref already spent (provider returns it)
  Built --> Unconfirmable: validity ends before inclusion
  Built --> [*]: signed and submitted
  Rejected --> [*]
```

| State | Caller sees | Exits |
|---|---|---|
| Rejected | `YieldLoanError` with a reason (`offer has expired`, `window opens at …`, `in default`) | none; the frontend shows the message (ERR-1 open: SDK errors still read "Something went wrong") |
| Built | CBOR plus outputs | sign and submit |
| Built stale | builds, then submit fails | none (LC-02 open) |
| Unconfirmable | accept or repay built with about one slot of validity left | submit fails or the tx is dropped (LC-11, LC-12 open) |

Accept validity: `[now − 30 s, min(start + maxValidityMs, now + 120 s, expiresAt)]`. An offer can be filled only while `now + maxValidityMs <= expiresAt`; `maxValidityMs` is now in the deployment file and `/api/config`.

## 3. Indexer

`backend/src/indexer.ts`, `main.ts`. One sync per tick.

```mermaid
stateDiagram-v2
  [*] --> Idle: no chain / deployment / SDK at boot
  [*] --> Scanning
  Polling --> Polling: same tip
  Polling --> Scanning: tip moved
  Scanning --> Rollback: block hash mismatch
  Rollback --> FullWipe: no fork point in 50 blocks
  Rollback --> Scanning
  FullWipe --> Scanning
  Scanning --> Polling: recordBlock
  Scanning --> ChainError: throw or timeout
  ChainError --> Polling: next tick
```

| State | API caller sees | Exits |
|---|---|---|
| Idle | `/api/config` 503 `not_deployed`; lists empty | restart only (IDX-7 open) |
| Polling / Scanning | fresh lists | next tick |
| Rollback | positions after the fork are unwound | scanning |
| Full wipe | every row gone until rescanned (IDX-5 open) | scanning |
| Chain error | last good data; `/api/health` still `ok: true` (API-1 open) | next tick |

Every chain request now times out after 30 s, so the loop cannot hang (IDX-2 fixed). Open: on the devnet a loan whose lender stake was never seen is invisible (IDX-1, LC-04); the SQLite file is not tied to a chain (IDX-6; `just demo` deletes it).

## 4. Position as indexed

`indexer.ts` reconcile, `store.ts`, `views.ts` (status from the wall clock at request time).

```mermaid
stateDiagram-v2
  [*] --> OfferLive: offer UTxO seen
  [*] --> Invisible: loan whose offer was never stored (devnet)
  OfferLive --> OfferExpired: now >= expiresAt
  OfferLive --> Active: same name seen active
  OfferLive --> Cancelled: UTxO gone
  OfferExpired --> Cancelled: UTxO gone
  Active --> RepayWindow: now >= repayFrom
  RepayWindow --> Claimable: now >= defaultFrom
  Active --> Repaid: gone, spentAt < defaultFrom
  RepayWindow --> Repaid: gone, spentAt < defaultFrom
  Claimable --> Defaulted: gone, spender found at or after defaultFrom
  Claimable --> Claimable: gone, spender not found (retry next sync)
  Cancelled --> OfferLive: rollback
  Repaid --> Active: rollback
  Defaulted --> Active: rollback
```

| State | API | Exits |
|---|---|---|
| Offer live | `/api/offers`, lender's `/api/offers?lender=` | accepted, cancelled, expiry |
| Offer expired | hidden from the market, kept in `?lender=` so the lender can cancel (LC-01 fixed, 7b0a645); not counted in `/api/stats` (API-2, LC-16 fixed) | cancel |
| Loan active / repay-window / claimable | `/api/loans` status | repay, claim |
| Repaid / Defaulted | status `repaid` / `defaulted`, events with the tx | rollback |

After `defaultFrom` a missing spender is retried, never guessed (7595842). Before it, a missing spender still closes at tip time with txHash `""` (IDX-3, LC-05 partly fixed). An offer accepted and closed between two polls is recorded as cancelled (LC-03 open). Offer views have no status field (LC-09 open).

## 5. Price cache

`backend/src/market/price.ts`, 5 min TTL, saved to disk.

```mermaid
stateDiagram-v2
  [*] --> NeverFetched
  [*] --> DiskOnly: warm()
  NeverFetched --> Fresh: fetch ok
  NeverFetched --> Unavailable: fetch fails or times out
  DiskOnly --> Fresh: fetch ok
  DiskOnly --> Stale: fetch fails
  Fresh --> Stale: TTL passed and fetch fails
  Stale --> Fresh: fetch ok
```

| State | User sees | Exits |
|---|---|---|
| Fresh | price and chart | TTL |
| Stale / disk only | old points, no age shown (PRICE-1 open) | next fetch |
| Unavailable | 503 `price_unavailable`; Borrow and Lend: "The ADA price is not available yet" | next fetch |

CoinGecko calls time out after 15 s (IDX-2 fixed; was "in-flight forever"). Any `days` value is its own cache key (PRICE-2 open).

## 6. Faucet

`POST /api/faucet` (`backend/src/routes/relay.ts`), SDK `faucet`.

```mermaid
stateDiagram-v2
  [*] --> Validate
  Validate --> Refused: 400 / 503 / 429
  Validate --> Queued: quota taken
  Queued --> Sending: one at a time
  Sending --> Sent: confirmed
  Sending --> Failed: error or 120 s
  Failed --> [*]: quota refunded
```

| State | Caller sees | Exits |
|---|---|---|
| Refused | 400 bad address, 503 `not_deployed` / `faucet_unavailable`, 429 `rate_limited` | retry later |
| Queued / Sending | request open, up to ~120 s | sent or failed |
| Sent | 200 `{ txHash }` | none |
| Failed | 502 `faucet_failed`, quota given back | retry |

Single-flight queue and refund fixed in 2279169 (FAU-1, FAU-3). Open: the devnet deployer is funded once and runs dry after about 19 calls (FAU-2).

## 7. Submit and chain proxy

`POST /api/submit` and `/api/chain/*` (`relay.ts`, `chain-proxy.ts`, `chain/blockfrost.ts`).

```mermaid
stateDiagram-v2
  [*] --> RateLimited: 429
  [*] --> NoChain: 503
  [*] --> Upstream
  Upstream --> Accepted: 2xx + hash (JSON or text)
  Upstream --> Rejected: 4xx
  Upstream --> Failed: 5xx / network / timeout
  Accepted --> [*]: caller polls the indexer
```

| State | Caller sees | Exits |
|---|---|---|
| Accepted | 200 `{ txHash }` | the frontend polls (section 11) |
| Rejected | 400 `submit_rejected` with the node's reason | fix and re-sign |
| Failed | 502 `submit_failed`: outcome unknown | the frontend re-enables Sign (TX-4 open) |
| Proxy, indexer down | 503 `chain_unavailable` (was 500; SUB-2 fixed) | retry |

The submit hash is accepted as JSON or bare text (SUB-1 fixed). Requests time out after 30 s. The backend does not track submitted transactions (SUB-3 open).

## 8. Demo lifecycle

`just demo` → `demo/scripts/up.sh`, `demo/src/setup.ts`; `just demo-down` → `down.sh`.

```mermaid
stateDiagram-v2
  [*] --> PortsFree: ports 8080/8787/5173 free?
  PortsFree --> Failed: in use ("run just demo-down")
  PortsFree --> Devnet
  Devnet --> Deployed
  Deployed --> Backend
  Backend --> Setup: fund, faucet, delegate, price, seed
  Setup --> Frontend
  Frontend --> Ready: URL printed
  Setup --> Failed: any error
  Failed --> [*]: partial state; just demo-down
  Ready --> [*]: just demo-down
```

| State | User sees | Exits |
|---|---|---|
| Ready | `✓ YieldLoan demo running at http://localhost:5173`; offers at 2, 5, 30 min, 30 d and 365 d per lender | `just demo-down` |
| Failed | red `✗` line and the log path in `demo/.run/` | `just demo-down`, then `just demo` |

`just demo` and `demo-down` exist and check ports first (DEMO-1 fixed in 300c0b1). Open: setup is not idempotent (DEMO-2); a backend that is down or undeployed is reported as "no ADA price" (DEMO-3).

## 9. Wallet

`frontend/src/app/wallet.tsx`, `components/WalletButton.tsx`, `lib/wallet/*`.

```mermaid
stateDiagram-v2
  [*] --> Disconnected
  Disconnected --> Discovering: Connect wallet
  Discovering --> Listed: wallets found
  Discovering --> NoneFound: none
  Listed --> Connecting: pick
  Connecting --> Connected: ok
  Connecting --> ConnectError: refused / wrong network / other
  ConnectError --> Connecting: retry
  Connected --> Disconnected: click chip / reload
```

| State | User sees | Exits |
|---|---|---|
| Discovering | "Looking for wallets…" | listed, none found (stuck if discovery rejects, WAL-3 open) |
| None found | "No wallet found. Install Eternl, Lace or Vespr…" | close |
| Connecting | buttons disabled | connected, error (no timeout, WAL-4 open) |
| Connect error | refused / wrong network / generic message | retry |
| Connected | address chip | click chip disconnects at once (WAL-5 open) |

Open: account switch, lock or network change in the extension go unnoticed (WAL-1); a devnet build still lists CIP-30 wallets that cannot tell preprod from devnet (WAL-2); a bad `VITE_DEMO_WALLETS` shows "Install Eternl…" (WAL-6).

## 10. Per-query data

`app/useApi.ts` and `components/ui.tsx` `Load`.

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Ready: ok
  Loading --> Error: fail
  Ready --> Refreshing: own tx confirmed or slow
  Refreshing --> Ready
  Refreshing --> Error
```

| State | User sees | Exits |
|---|---|---|
| Loading | "Loading…" | ready, error (no timeout) |
| Ready | the screen; empty lists say "none yet" | refresh after the user's own tx only |
| Error | "Can't reach the YieldLoan server" or the backend message | page reload only (DATA-1 open) |

Open: no polling and no indexer-lag signal (DATA-2, API-1); the staking yield silently falls back to 2.08% (DATA-3).

## 11. Transaction flow

`app/tx.tsx`, `lib/tx/flow.ts`.

```mermaid
stateDiagram-v2
  [*] --> Review: startTx
  Review --> [*]: Cancel / Escape
  Review --> Building: Sign
  Building --> Signing
  Building --> ReviewError: build error
  Signing --> Submitting
  Signing --> ReviewError: declined
  Submitting --> Pending: txHash
  Submitting --> ReviewError: rejected / 502
  ReviewError --> Building: Sign again
  Pending --> Confirmed: indexed
  Pending --> Slow: 90 s
```

| State | User sees | Exits |
|---|---|---|
| Review | summary lines (lock, get, repay window, reserve), Cancel and Sign; "Connect a wallet first." without a wallet (TX-6 open) | sign, cancel |
| Building / Signing / Submitting | "Preparing…" / "Confirm in your wallet…" / "Sending…"; Cancel disabled | next stage or error (a hung wallet has no exit, TX-3 open) |
| Review error | message, Sign enabled again | retry, cancel |
| Pending | toast "Sent. Waiting for the chain…" | confirmed, slow |
| Confirmed | toast, every screen refreshes | close |
| Slow | toast "It will appear once confirmed" | close; never re-checked (TX-4, LC-10 open) |

Open: a second tx during Pending can clear the first's stage and toast (TX-1); actions stay live until the indexer sees the tx (TX-2); a reload loses the flow (TX-5).

## 12. Borrow form

`screens/Borrow.tsx`, `lib/loan.ts` `pickOffer`.

```mermaid
stateDiagram-v2
  [*] --> Gated
  Gated --> Form: config and price ready
  Form --> QuoteLoading: term change
  QuoteLoading --> Matched
  QuoteLoading --> NoMatch
  QuoteLoading --> QuoteError
  Matched --> Review: Borrow
```

| State | User sees | Exits |
|---|---|---|
| Gated | "Loading…", error, or "The ADA price is not available yet." | config and price ready |
| No match | "No offer for this loan size and term yet. Try another." | edit |
| Matched | You get / lock / repay / by / cost; Borrow enabled | review |

Terms are 30/60/90 d (plus 2, 5, 30 min on the devnet) inside the Settings bounds; preprod's 14 d minimum keeps the list non-empty (FORM-3 fixed by 1f6ef31). Open: offers are not refetched while open (FORM-1); empty or garbage ADA becomes 0 and balances are not checked (FORM-2); only exact grid terms can be taken, so the seeded 365 d offers are Market-only until V2 adds 1/3/6/12-month chips (FORM-4).

## 13. Lend form

`screens/Lend.tsx`.

```mermaid
stateDiagram-v2
  [*] --> Gated
  Gated --> Invalid
  Gated --> Valid
  Invalid --> Valid: edit
  Valid --> Invalid: edit
  Valid --> Review: Create offer
  Review --> BuildError: no stake key / not enough tUSDC
```

| State | User sees | Exits |
|---|---|---|
| Invalid | Create offer disabled, field marked invalid, a hint | edit |
| Valid | "You earn ≈ …" | review |
| Build error | "Something went wrong" (ERR-1 open) | cancel |

Open: the tUSDC balance is not checked before review (FORM-2).

## 14. Loan row actions

`components/LoansTable.tsx` `actionFor`; status comes from the backend at fetch time.

```mermaid
stateDiagram-v2
  Active --> RepayWindow: now >= repayFrom (on refetch)
  RepayWindow --> Claimable: now >= defaultFrom (on refetch)
  RepayWindow --> Repaid: repay indexed
  Claimable --> Defaulted: claim indexed
```

| State | User sees | Exits |
|---|---|---|
| Active | dates, no action | time |
| Repay window | borrower: Repay | repay |
| Claimable | lender: Claim ADA | claim |
| Repaid / Defaulted | no action | none |
| Own offer (open or expired) | Cancel | cancel |

Open: status does not move with the clock while the page is open (LOAN-1); a loan closed elsewhere keeps its button (LOAN-2); a pending repay keeps Repay live (TX-2).

## 15. Routing

`app/routes.tsx`.

```mermaid
stateDiagram-v2
  [*] --> ChunkLoading: known route
  ChunkLoading --> Screen
  ChunkLoading --> DefaultError: import fails
  [*] --> DefaultError: unknown path
```

| State | User sees | Exits |
|---|---|---|
| Chunk loading | "Loading…" | screen |
| Screen | the page under the nav | navigation |
| Default error | React Router's "Unexpected Application Error", no nav | back button (ROUTE-1 open) |

There is no `/positions/:name` page (ROUTE-2 open).
