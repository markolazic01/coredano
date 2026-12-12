# State machines

One section per machine: a diagram, then state → what the user (or caller) sees → exits. It describes the code on `s1/v2` after the state-machine fixes. Gap ids come from the state review; their outcome is in `docs/stage1/status/review.md` ("State-machine gaps"). "Open" marks what is still not fixed.

Contents: [Position on-chain](#1-position-on-chain) · [SDK builders](#2-sdk-builders) · [Indexer](#3-indexer) · [Position as indexed](#4-position-as-indexed) · [Price cache](#5-price-cache) · [Settings pause flag](#6-settings-pause-flag) · [Faucet](#7-faucet) · [Submit and chain proxy](#8-submit-and-chain-proxy) · [Demo lifecycle](#9-demo-lifecycle) · [Wallet](#10-wallet) · [Per-query data](#11-per-query-data) · [Transaction flow](#12-transaction-flow) · [Offer book (Borrow)](#13-offer-book-borrow) · [Lend form](#14-lend-form) · [Portfolio cards](#15-portfolio-cards) · [Routing](#16-routing)

## 1. Position on-chain

Validator `yieldloan` (`on-chain/validators/`, spec/yieldloan.md). Accept requires `opened_at < repay_from < default_from`, and the Settings validator range-checks every field (window inside the shortest term, non-negative grace and fees, positive bounds), so no loan is born inside its repay window or already claimable (LC-06, LC-07). Shipped bounds: preprod terms 14 d to 365 d, 7 d window, 3 d grace; devnet 2 min to 365 d, 1 min window and grace.

```mermaid
stateDiagram-v2
  [*] --> OfferOpen: MintPosition (not paused)
  OfferOpen --> OfferExpired: t >= expires_at
  OfferOpen --> Cancelled: CancelOffer
  OfferExpired --> Cancelled: CancelOffer
  OfferOpen --> BeforeWindow: AcceptOffer (upper <= expires_at, not paused)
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
| Offer open | row in the Borrow offer book; lender's Portfolio, Lending | accept (borrower), cancel (lender), time → expired |
| Offer expired | lender's Portfolio only, with Cancel | cancel |
| Active, before window | Portfolio: countdown, "Repay opens {date}" disabled | time → repay window |
| Active, repay window | borrower: Repay (Needs action) | repay; time → claimable |
| Active, claimable | lender: Claim (Needs action) | claim |
| Cancelled / Repaid / Defaulted | History (NFT burned) | none |

At `repay_from` Repay passes; at `default_from` Repay fails and ClaimDefault passes (no gap, no overlap). Pause blocks only MintPosition and AcceptOffer. Open: the validator still lets an offer be minted already expired; the SDK refuses it (LC-14, section 2).

## 2. SDK builders

`off-chain/src/yieldloan/tx.ts`, `chain.ts`, `validity.ts`. Each `build*` reads live chain state, checks the guards, and returns unsigned CBOR or throws `YieldLoanError { reason, retryAt? }`.

```mermaid
stateDiagram-v2
  [*] --> Read: build*()
  Read --> Gone: position UTxO spent (taken or closed)
  Read --> Rejected: paused / fee > max / bad terms / unordered Settings
  Read --> TooEarly: before repay_from or default_from
  Read --> TooLate: inside the submit margin before expires_at / default_from
  Read --> Built: guards pass
  Built --> [*]: signed and submitted
```

| State | Caller sees | Exits |
|---|---|---|
| Gone | reason `gone`: "is no longer open" / "is already closed" | none; the UI shows "Taken" |
| Rejected | reason `rejected` and the rule | none |
| Too early | reason `too-early`, `retryAt` = slot-aligned time it opens | retry at `retryAt` |
| Too late | reason `too-late` | none |
| Built | CBOR with a validity range that can still be confirmed | sign and submit |

Settings is found by its NFT, not a fixed ref, and a position only while its UTxO is unspent (LC-02). Accept and repay keep `SUBMIT_MARGIN_MS` before their deadlines; a repay range may end exactly at `default_from` (LC-11, LC-12). `createOffer` refuses `expires_at` under 60 s ahead (LC-14). `decodeSettings(utxo, deployment)` reads the live Settings datum for the backend (LC-15).

## 3. Indexer

`backend/src/indexer.ts`, `indexer-status.ts`. One sync per tick; its outcome drives the reported state.

```mermaid
stateDiagram-v2
  [*] --> Idle: no chain / SDK / deployment (reason)
  [*] --> Starting
  Idle --> Starting: deployment appears (re-read each tick)
  Starting --> Synced: sync ok
  Synced --> Synced: sync ok
  Synced --> Stale: no good sync for 10 polls (>= 30 s)
  Starting --> Error: sync throws or times out
  Synced --> Error: sync throws or times out
  Error --> Synced: sync ok
  Stale --> Synced: sync ok
  Synced --> Starting: chain reset or new deployment (tables cleared)
```

| State | `/api/health` | Lists | Exits |
|---|---|---|---|
| Idle | `ok: false`, `indexer.state: idle`, `reason` | empty, `syncing: true` | deployment file appears |
| Starting | `ok: false`, `starting` | may be empty, `syncing: true` | first sync |
| Synced | `ok: true`, `synced`, `lagMs` | current, `syncing: false` | error, stale, reset |
| Stale / Error | `ok: false`, `lastError` | last good data, `syncing: true` | next good sync |

A rollback unwinds to the fork point; no common block in the kept window means a reset devnet: every chain-derived table (rewards included) is cleared and `resets` counts it (IDX-5, IDX-6, IDX-7). A block the provider can't find is an error, not a fork. Every chain call times out after 30 s (IDX-2). Writes of one sync are one transaction, and the tip is re-read after the scan (IDX-8).

## 4. Position as indexed

`indexer.ts` reconcile, `store.ts`, `views.ts`. Status follows the chain clock (last tip time, advanced since seen), not the server's (LC-13).

```mermaid
stateDiagram-v2
  [*] --> OfferOpen: offer UTxO seen
  [*] --> Active: loan seen (lender stake from script tx history)
  OfferOpen --> OfferExpired: chain time >= expiresAt
  OfferOpen --> Active: same name seen active
  OfferOpen --> Active: vanished, spender's outputs hold it active
  OfferOpen --> Cancelled: vanished, NFT burned
  OfferExpired --> Cancelled: vanished, NFT burned
  Active --> RepayWindow: chain time >= repayFrom
  RepayWindow --> Claimable: chain time >= defaultFrom
  Active --> Repaid: spender found, before defaultFrom
  RepayWindow --> Repaid: spender found, before defaultFrom
  Claimable --> Defaulted: spender found, at or after defaultFrom
  Claimable --> Claimable: spender unknown (row kept live, retried)
```

| State | API | Exits |
|---|---|---|
| Offer open | `/api/offers` (`status: open`), lender's `?lender=` | accepted, cancelled, expiry |
| Offer expired | only `?lender=` (`status: expired`); not in `/api/stats` | cancel |
| Offer cancelled | `status: cancelled`, `closedAt` | none |
| Loan active / repay-window / claimable | `/api/loans`, `openedAt` from the accept tx | repay, claim |
| Repaid / Defaulted | status, events with the real tx | rollback |

Spenders are never guessed: an unknown spender keeps the row live, and an offer accepted and closed between polls is followed through its spender's outputs (IDX-3, LC-03, LC-05). Loans whose lender stake the store never saw are found from the script address's tx history (IDX-1, LC-04). A known position that stops decoding is kept and counted in `undecodable` (IDX-4). Closed rows stay, so `/api/positions/:name` answers after close.

## 5. Price cache

`backend/src/market/price.ts`: two CoinGecko series (1 day, 1 year), 5 min TTL, 15 s timeout, saved to disk.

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
  Unavailable --> Fresh: job retries with backoff
```

| State | User sees | Exits |
|---|---|---|
| Fresh | price; `stale: false`, `fetchedAt` | TTL |
| Stale / disk only | old points with `stale: true`; `adaUsdAt` says how old (PRICE-1) | next fetch |
| Unavailable | `adaUsd: null`; `/api/offers?minLoanSize=` 503 `price_unavailable` | next fetch |

Any `days` is cut from one of the two series, so it never costs its own upstream call (PRICE-2). Failed or empty job runs retry sooner with backoff (JOB-1).

## 6. Settings pause flag

`backend/src/settings-watch.ts`: every 10 polls, the UTxO holding the Settings NFT is read and decoded with the SDK's `decodeSettings` (LC-15).

```mermaid
stateDiagram-v2
  [*] --> Unknown
  Unknown --> Known: one Settings UTxO decodes
  Known --> Known: re-read (paused may flip)
  Known --> Known: chain error (last value kept)
  Known --> Unknown: none or several found, or no deployment
```

| State | User sees | Exits |
|---|---|---|
| Unknown | `/api/config` has no `paused`; the app assumes not paused | next read |
| Known, running | `paused: false` | next read |
| Known, paused | `paused: true`: paused banner, "Loans paused" on every row and on Post | next read |

## 7. Faucet

`POST /api/faucet` (`backend/src/routes/relay.ts`), SDK `faucet`.

```mermaid
stateDiagram-v2
  [*] --> Validate
  Validate --> Refused: 400 / 503 / 429
  Validate --> Queued: quota taken
  Queued --> Sending: one at a time
  Sending --> Sent: confirmed
  Sending --> Failed: error or timeout
  Failed --> [*]: quota refunded
```

| State | Caller sees | Exits |
|---|---|---|
| Refused | 400 bad address, 503 `not_deployed` / `faucet_unavailable` (no deployer key, known at boot), 429 `rate_limited` | retry later |
| Queued / Sending | request open | sent or failed |
| Sent | 200 `{ txHash }` | none |
| Failed | 503 `faucet_empty` / `chain_unavailable`, 504 `faucet_timeout` (sent, not confirmed), else 502 `faucet_failed`; quota given back | retry |

The devnet deployer is topped up before each send (FAU-2). Single flight and refund: FAU-1, FAU-3.

## 8. Submit and chain proxy

`POST /api/submit`, `/api/chain/*` (`relay.ts`, `chain-proxy.ts`, `chain/blockfrost.ts`).

```mermaid
stateDiagram-v2
  [*] --> RateLimited: 429
  [*] --> NoChain: 503 chain_unavailable
  [*] --> Upstream
  Upstream --> Accepted: 2xx + hash (JSON or text)
  Upstream --> Rejected: ledger refused
  Upstream --> Busy: provider 429
  Upstream --> Unknown: network / timeout / unreadable answer
  Accepted --> [*]: the frontend tracks it (section 12)
```

| State | Caller sees | Exits |
|---|---|---|
| Accepted | 200 `{ txHash }` | tracked |
| Rejected | 400 `submit_rejected` with the node's reason | fix and re-sign |
| Busy / no chain | 503 `chain_busy` / `chain_unavailable` | retry |
| Unknown | 502 `submit_failed`: outcome unknown | the frontend tracks the locally computed hash, re-sign locked (SUB-3, TX-4) |
| Proxy | upstream answer; `txs/{hash}` 200 once on chain, 404 before; 503 indexer down, 504 `chain_timeout` | retry |

## 9. Demo lifecycle

`just demo [fresh]` → `demo/scripts/up.sh`, `demo/src/setup.ts`; `just demo-down` → `down.sh`.

```mermaid
stateDiagram-v2
  [*] --> Ports
  Ports --> Failed: 8787 / 5173 taken, or 8080 not a healthy devnet
  Ports --> Reuse: healthy devnet on 8080
  Ports --> Devnet: free (or fresh, ours)
  Devnet --> Deploy
  Reuse --> Deploy: reference script missing
  Reuse --> Backend: reference script on chain
  Deploy --> Backend
  Backend --> Setup: plan per wallet, skip done steps
  Setup --> Frontend
  Frontend --> Ready: URL printed
  Setup --> Failed: error, real cause named
  Ready --> [*]: just demo-down
```

| State | User sees | Exits |
|---|---|---|
| Ready | `✓ YieldLoan demo running at http://localhost:5173`; seeded offers up to 365 d per lender | `just demo-down`, `just e2e` |
| Failed | red `✗` line, the cause and the log in `demo/.run/` | fix, rerun `just demo` (setup resumes) |

`demo-down` stops only the process groups and devnet PIDs it recorded; a reused devnet keeps running (DEMO-1). Reruns never re-register stake keys or seed duplicate offers (DEMO-2). The price wait and pool lookup name the real cause (DEMO-3).

## 10. Wallet

`frontend/src/lib/wallet/machine.ts`, `app/wallet.tsx`. Every attempt has an id; a late answer for an old attempt is ignored (WAL-4).

```mermaid
stateDiagram-v2
  [*] --> Disconnected
  [*] --> Restoring: reload with a saved wallet id
  Restoring --> Connected: silent reconnect
  Restoring --> Disconnected: failed
  Disconnected --> Discovering: open picker
  Discovering --> Listed
  Discovering --> NoneFound
  Discovering --> LoadFailed: wallet code failed to load
  Listed --> Connecting: pick
  ConnectError --> Connecting: pick again
  Connecting --> Connected
  Connecting --> ConnectError: refused / wrong network / 60 s timeout
  Connected --> Connected: issue (wrong-network / locked / account-changed) set or cleared
  Connected --> Disconnected: disconnect
```

| State | User sees | Exits |
|---|---|---|
| Discovering / Listed | picker, inside the sheet when needed (TX-6) | pick, close |
| None found / Load failed | install hint / "couldn't load wallets" with Retry (WAL-3) | retry, close |
| Connecting | the wallet's prompt; picker locked | answer, timeout, close |
| Connect error | reason in the picker | pick again, close |
| Connected | address chip, ADA and tUSDC in the menu | disconnect |
| Connected + issue | banner (wrong network, locked, account changed); builds blocked | fix in the wallet; re-checked on focus and before each build (WAL-1, WAL-2) |

On devnet the picker lists the demo wallets only (WAL-6).

## 11. Per-query data

`frontend/src/app/useApi.ts`, `lib/api/client.ts`, `app/Banners.tsx`.

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Ready: ok
  Loading --> Error: fail or 15 s timeout
  Error --> Loading: Retry
  Ready --> Ready: poll (20 s), focus, confirmed tx
  Ready --> Ready: background reload fails (last data kept)
```

| State | User sees | Exits |
|---|---|---|
| Loading | skeleton after 150 ms (no "Loading…" text) | settle |
| Error | plain message and Retry (DATA-1) | retry |
| Ready | data; estimates labelled (DATA-3) | poll |
| Health behind | bar "Catching up with the chain" when `indexer.state` is not `synced` or the tip is > 5 min old; "Can't reach the server" when health fails (DATA-2) | next health poll |

## 12. Transaction flow

`frontend/src/lib/tx/machine.ts` (sheet + tracked list), `lib/tx/flow.ts`, `app/tx.tsx`. Each flow has an id; events from an old flow are ignored (TX-1).

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Review: open(action)
  Review --> Working: Sign
  Working --> Working: building → signing → submitting
  Working --> Declined: wallet declined
  Working --> Taken: position gone
  Working --> Error: build / sign timeout, rejected, other
  Working --> Tracking: 200 txHash or 502 outcome unknown
  Declined --> Working: try again
  Error --> Working: try again
  Review --> Closed: close
  Tracking --> Closed: close (keeps tracking)
```

Tracked transaction (persisted in sessionStorage, resumed after reload, TX-5):

```mermaid
stateDiagram-v2
  [*] --> Confirming
  [*] --> Unknown: 502 submit_failed
  Confirming --> Slow: not indexed after 90 s
  Confirming --> Done: indexed
  Slow --> Done: indexed
  Unknown --> Done: indexed
  Confirming --> Dropped: not on chain after validity + 3 min
  Slow --> Dropped
  Unknown --> Dropped
```

| State | User sees | Exits |
|---|---|---|
| Review | sheet: before → after, dates, cost, "no liquidation" | Sign, close |
| Working | stepper; build 60 s and sign 180 s limits; "Stop waiting" abandons without submitting (TX-3) | next step, failure |
| Declined / Taken / Error | plain sentence, details toggle (ERR-1) | try again, close |
| Confirming / Slow | toast; the position shows "Being filled…" / "Pending" and its actions are locked (TX-2) | indexed, dropped |
| Unknown | "Outcome unknown, checking the chain"; re-sign locked | the chain answers |
| Done | success sentence; every screen refreshes | dismiss |
| Dropped | "Nothing happened, safe to try again" | dismiss |

Done means indexed, not merely submitted: the app polls `/api/chain/txs/{hash}` and the index (TX-4, SUB-3, LC-10).

## 13. Offer book (Borrow)

`frontend/src/lib/offerBook.ts`, `screens/Borrow.tsx`. Every listed offer gets a fillability, checked in this order (FORM-2, FORM-4); "Best for you" is the first fillable row for the ask.

```mermaid
stateDiagram-v2
  [*] --> NoWallet
  NoWallet --> WrongNetwork: connected
  WrongNetwork --> Paused
  Paused --> Expired
  Expired --> Expiring
  Expiring --> Own
  Own --> Pending
  Pending --> NeedAda
  NeedAda --> NoCollateral
  NoCollateral --> Fillable
  note right of NoWallet: each arrow = the previous check passed
```

| Fillability | Row shows | Exits |
|---|---|---|
| no-wallet | "Connect to check" under the table | connect |
| wrong-network / paused | banner; row disabled | fix network / unpause |
| expired | hidden from the market; status not `open` counts as expired | none |
| expiring | `now + maxValidityMs >= expiresAt`: can't be confirmed in time | none |
| own / pending | your offer / a tx of yours is in flight | indexed |
| need-ada | "Need {n} more ADA" (collateral + 2 ADA costs) | fund the wallet |
| no-collateral | no 5 ADA collateral UTxO | add one |
| fillable | Borrow button | sheet (section 12) |

The "fillable only" switch hides the rest and shows the hidden count (persisted). The book refreshes every 20 s; an offer taken under you ends the flow as Taken, "Taken a moment ago" (FORM-1).

## 14. Lend form

`frontend/src/lib/lendForm.ts`, `screens/Lend.tsx`: one check per render, first failing wins.

```mermaid
stateDiagram-v2
  [*] --> NoTerms: Settings give no term
  [*] --> Empty
  Empty --> Invalid: not a number
  Empty --> BelowMin
  Empty --> BadExtra: extra not 0–5 %
  Empty --> NoWallet
  NoWallet --> Checking: wallet connected
  Checking --> ExceedsBalance
  Checking --> NoStakeKey
  Checking --> Ready
  Ready --> [*]: Post → sheet (section 12)
```

| State | Under the Post button | Exits |
|---|---|---|
| no-terms | "No loan terms are available on this deployment." (FORM-3) | none |
| empty / invalid / below-min / bad-extra | the matching sentence | edit |
| no-wallet | readout shown; Post asks to connect | connect |
| checking | "Checking your wallet…" | balances read |
| exceeds-balance | "You have X. Lower the amount or get test funds." | edit, faucet |
| no-stake-key | "Lending needs a wallet address with a stake key" | other wallet |
| ready | live APR, walk-away price, riskier chip | Post |

Terms: 1/3/6/12 months plus Custom up to `maxDurationMs`; short demo terms on devnet only.

## 15. Portfolio cards

`frontend/src/lib/portfolio.ts`, `screens/Portfolio.tsx`. A loan's phase comes from the clock, so the card changes without a refetch (LOAN-1).

```mermaid
stateDiagram-v2
  [*] --> BeforeWindow
  BeforeWindow --> WindowOpen: now >= repayFrom
  WindowOpen --> Closing: now >= defaultFrom − 10 s
  Closing --> Claimable: now >= defaultFrom
  WindowOpen --> Repaid: repay indexed
  Claimable --> Defaulted: claim indexed
```

| Phase | Borrower sees | Lender sees | Exits |
|---|---|---|---|
| before-window | countdown, "Repay opens {date}" disabled, .ics | countdown | time |
| window-open | Needs action: Repay | waiting | repay, time |
| closing | too late to send a repay safely | waiting | time |
| claimable | defaulted soon, no action | Needs action: Claim | claim |
| repaid / defaulted | History (last 20) | History | none |

Own offers sit under Lending with Cancel, expired ones flagged. A pending tx locks its card's action (LOAN-2).

## 16. Routing

`frontend/src/app/routes.tsx`.

```mermaid
stateDiagram-v2
  [*] --> Borrow: /
  [*] --> Lend: /lend
  [*] --> Portfolio: /portfolio
  [*] --> Position: /positions/:name
  [*] --> Borrow: /borrow, /market, /earn (redirect)
  [*] --> Portfolio: /loans (redirect)
  [*] --> Lend: /crash-test (redirect)
  [*] --> NotFound: any other path
  Borrow --> RouteError: chunk or render fails
```

| State | User sees | Exits |
|---|---|---|
| Page | the screen inside the layout; each route is its own chunk | nav |
| Position | one offer or loan with its events (ROUTE-2) | nav |
| NotFound | "Page not found" inside the layout (ROUTE-1) | nav home |
| Route error | plain message with Reload, inside the layout | reload |
