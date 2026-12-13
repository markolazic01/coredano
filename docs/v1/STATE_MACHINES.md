# YieldLoan v1 state machines and test checklist

Every rule of spec/v1.md sections 4.1 to 4.4, every "never possible" item and every edge case of section 10, as a numbered checklist. Step 3 (verify) audits this file: each id must have a **passing and a failing test** in each layer named on its row, and the test's name must contain the id (Aiken: `sm_t04_...`; Vitest / Playwright: a title starting `SM-T04`). Transaction shapes: `docs/v1/INTERFACES.md` section 1.6.

Contents: [1 Diagrams](#1-diagrams) · [2 Test files](#2-test-files-per-layer) · [3 Position rules SM-*](#3-position-loan-validator-sm) · [4 Stake, price, Settings SM-S / SM-PR / SM-ST](#4-stake-script-price-record-settings) · [5 Never possible NP-*](#5-never-possible-np) · [6 Edge cases EC-*](#6-edge-cases-ec) · [7 Use cases UC1-UC10](#7-use-cases-end-to-end) · [8 Vote trial lessons](#8-lessons-from-the-vote-trial-trialvote-split)

## 1. Diagrams

### 1.1 Position (spec 4.1)

```mermaid
stateDiagram-v2
  [*] --> Offer: Create (mint state + lender, register + delegate stake)
  Offer --> Active: Take (before expires_at, fresh price, not paused; mint borrower token c)
  Offer --> Offer: SetPayouts (lender)
  Offer --> [*]: Close (lender; burn state + lender; deregister)
  Active --> Active: GiveNotice (Renewable, due None; lender or borrower) / SetPayouts (lender)
  Active --> Offer: Repay, KeepLending and upper < until (cycle + 1)
  Active --> Ended: Repay (otherwise) / ClaimDefault (at or after due + grace)
  Ended --> Ended: SetPayouts (lender)
  Ended --> [*]: Close (lender)
```

### 1.2 Inside Active: time

```mermaid
stateDiagram-v2
  direction LR
  state "running (Renewable, due None)" as running
  state "before window" as before
  state "repay window [due - window, due)" as window
  state "grace [due, due + grace)" as grace
  state "claimable [due + grace, ...)" as claimable
  running --> before: GiveNotice sets due = first period end >= upper + notice
  [*] --> running: Take, Renewable
  [*] --> before: Take, PayBack / KeepLending (due = opened_at + term)
  before --> before: SetPayouts (lender)
  before --> window: time
  window --> grace: time
  grace --> claimable: time
  window --> [*]: Repay
  grace --> [*]: Repay
  claimable --> [*]: ClaimDefault
```

```
 opened_at ───────────── term ───────────── due ───── grace ─────►
                         [ repay_window_ms )[ grace_ms )
                         ▲ Repay allowed here           ▲ ClaimDefault from here (inclusive)
 Renewable: period k ends at opened_at + k × term_ms; no transaction renews it.
```

### 1.3 Who may do what

| Action | Lender token | Borrower token (current cycle) | Anyone |
|---|---|---|---|
| Create | becomes lender (minted) | | |
| Take | | becomes borrower (minted) | ✓ |
| Repay | | ✓ (burned) | |
| ClaimDefault | ✓ | | only if `proceeds_to = Some(a)` |
| GiveNotice | ✓ | ✓ | |
| SetPayouts | ✓ (a dated Active: before its repay window) | | |
| Close | ✓ (burned) | | |
| Withdraw rewards | ✓ (`rewards_to = None`) | | only if `rewards_to = Some(a)` |
| Change pool | ✓ | | |
| Change vote | | ✓ | |
| Vote → AlwaysAbstain | | a borrower token of this position burned (Repay) | |
| Deregister | ✓ and state token burned (Close) | | |
| Transfer a token | holder of that token | holder of that token | |

Settings `paused` blocks only Create and Take.

## 2. Test files per layer

| Alias | File | Owner |
|---|---|---|
| `oc/create` `oc/take` `oc/repay` `oc/claim` `oc/notice` `oc/payouts` `oc/close` `oc/mint` `oc/general` `oc/props` | `on-chain/lib/yieldloan/tests/<name>.ak` | 1a |
| `oc/stake-register` `oc/stake-delegate` `oc/stake-withdraw` `oc/stake-deregister` | `on-chain/lib/stake/tests/<name minus "stake-">.ak` | 1b |
| `oc/attacks` | `on-chain/lib/yieldloan/tests/attacks.ak` (SEC-* attacks by mutation; NP-20 several position tokens in one wallet) | verify |
| `oc/security` | `on-chain/lib/yieldloan/tests/security.ak` (security review regressions) | verify |
| `oc/price` `oc/admin` | `on-chain/lib/price/tests/<name>.ak` | 1b |
| `oc/settings` | `on-chain/validators/settings.ak` (inline tests) | 1b |
| `sdk/model` | `off-chain/src/yieldloan/lifecycle*.model.test.ts` (Create and Take in `lifecycle`, Repay / ClaimDefault / GiveNotice in `lifecycle-loan`, SetPayouts, SM-G and the NP / EC rows in `lifecycle-rows`) and `flows.model.test.ts`: an executable model of 4.1 / 4.2 with a clock; every builder's guard is checked against it (pass and refuse) | 1c |
| `sdk/holdings` | `off-chain/src/yieldloan/holdings.model.test.ts`: a wallet holding several position tokens (both sides, several per UTxO, fast-check over groupings) acts on or transfers one; every other token stays put, and each built transaction passes the compiled scripts | 1c |
| `sdk/stake` | `off-chain/src/yieldloan/stake.model.test.ts` | 1c |
| `sdk/codec` | `off-chain/src/yieldloan/codec.test.ts` (round trips + byte vectors shared with `oc/general`) | 1c |
| `dn/neg` | `off-chain/test/v1/negative.integration.test.ts`: adversarial transactions on the devnet. Each test builds the honest SDK transaction, changes one part (`BuiltTx.parts`, `rebuild`) and expects two refusals: local evaluation, and the node with `evaluator: null` (section 8.9). Helpers: `off-chain/test/v1/harness.ts` | 1c |
| `dn/flows` | `off-chain/test/v1/flows.integration.test.ts`: every flow through the SDK on the devnet, including pause (EC-13) on its own deployment, pool and vote (the app shows neither) and the slot edges EC-04 / EC-05 (one slot off is refused twice, as in dn/neg). `just test` runs both dn suites through `just -f off-chain/Justfile integration` when the devnet answers | 1c |
| `e2e/ucN` | `demo/e2e/ucN-<name>.spec.ts` (Playwright on the running v1 demo, section 7) | 1f |
| `e2e/edge` | `demo/e2e/edge.spec.ts` | 1f |

A row's "e2e" column names the devnet layer: `e2e/*` (through the app) or `dn/*` (through the SDK) when the app cannot express the transaction. "—" means the layer cannot build it at all (for example an on-chain-only malformed datum); the on-chain and SDK columns are then mandatory.

**The `@full` e2e specs (audit F3).** The 17 `@full` Playwright tests (`E2E_FULL=1`) were not run in the v1 fix round: chain time is the bottleneck. Their failing cases are covered without the app instead: at the chain level by `dn/neg` (24/24 green on the devnet with the real validators, 12 Dec 19:32 UTC; for example SM-C03, SM-R03, SM-T06, SM-P04; the two tests added for external review 2, SM-C06 and SM-PR05, green 12 Dec 23:1x UTC against the review-2 validators, the other 24 not rerun since) and `dn/flows` (EC-13 pause, EC-04 / EC-05 slot edges), on chain by `oc/*`, in the SDK by `sdk/model`, and at the app's action layer by `frontend/src/lib/position.test.ts` ("who cannot act": SM-X01, SM-X02, SM-D02, SM-R03, SM-N01 fails; F5 SM-T03; SM-P04). The `@full` specs stay as walk-throughs of what a user does; run them with `E2E_FULL=1 npx playwright test --grep @full` on the 5310/5311 stack when there is time.

## 3. Position (loan validator), SM-*

### Create, SM-C

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-C01 | `Create { seed }` mints exactly +1 state (`00 ++ id`) and +1 lender (`01 ++ id`), `id = blake2b_224(cbor(seed))`, seed spent | seed not spent; other names; a second token of either; any other token of the policy | oc/create | sdk/model | e2e/uc1 |
| SM-C02 | Exactly one output at the loan payment credential: enterprise address, inline `Offer { terms, cycle: 0, expires_at }`, value exactly state + `principal_amount` of the principal + lovelace, no reference script | two outputs; stake credential set; datum hash; cycle ≠ 0; principal short or over; foreign token; reference script | oc/create | sdk/model | e2e/uc1 |
| SM-C03 | Terms inside Settings: `principal_asset` = Settings asset; `principal_amount >= min_principal`; `min_ratio_bps <= ratio_bps <= max_ratio_bps`; `min_duration_ms <= term_ms <= max_duration_ms`; `min_collateral_lovelace > 0`; each `Some(a)` payout address payable and not the loan script | each bound broken by one unit; unpayable or loan-script payout address | oc/create | sdk/model | dn/neg |
| SM-C04 | Settings reference input holds the Settings NFT and is not paused | no Settings; fake Settings (no NFT); paused | oc/create | sdk/model | dn/flows (EC-13) |
| SM-C05 | The tx registers this position's stake script: `RegisterCredential(Script(stake_hash(loan_policy, id)))`, hash computed from `stake_template` | no registration; registration of another script | oc/create | sdk/model | dn/neg |
| SM-C06 | The Offer holds at least `min_reserve` = 3,000,000 lovelace, so every later output (the largest is an Ended output at the staked address with both payouts set) meets the ledger minimum and Repay can always succeed; KeepLending `until <= 2^63 - 1`. The SDK sizes the reserve to at least that, `buildTake` refuses an offer below the live ledger minimum of its largest output, and the backend never lists an offer below the floor (external review 2, item 1) | 2,999,999 lovelace; the review's 1,800,000 (between the Offer's and the Ended output's minimum); `until = 2^63` | oc/create | sdk/model | dn/neg |

### Take, SM-T

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-T01 | Spends an `Offer` only | `Take` on Active or Ended | oc/take | sdk/model | dn/neg |
| SM-T02 | `upper <= expires_at`, both bounds finite, `upper - lower <= max_validity_ms` | upper after expiry; infinite bound; range too wide | oc/take | sdk/model | e2e/uc2 |
| SM-T03 | Settings authentic and not paused | paused; fake Settings | oc/take | sdk/model | dn/flows (EC-13) |
| SM-T04 | Price record: reference input holds `price_nft`; `num > 0`, `den > 0`; `as_of <= lower`; `lower - as_of <= max_price_age_ms`; `min_price <= num/den <= max_price` | no price input; fake price (no NFT); stale by 1 ms; future `as_of`; below min; above max; zero num or den | oc/take | sdk/model | e2e/edge (EC-01, EC-02) |
| SM-T05 | `collateral_lovelace = max(min_collateral_lovelace, ceil(principal × ratio_bps × 1e6 × den / (10000 × num)))` | one lovelace less; floor rounding; ignoring the floor | oc/take, oc/props | sdk/model | e2e/uc2 |
| SM-T06 | Mints exactly +1 borrower token named for the Offer's `cycle`; nothing else under the policy | no borrower token; name of another cycle; two; a second state token | oc/take | sdk/model | dn/neg |
| SM-T07 | One Active output at `Address(Script(loan), Inline(Script(stake_hash)))`, value exactly state + `collateral + reserve` (reserve = the Offer's lovelace), inline `Active` with the same `terms` and `cycle`, `opened_at = upper`, `due = Some(opened_at + term_ms)` (None for Renewable), `clock` = Settings values | wrong stake credential (key, other script, none); collateral short; reserve taken; terms or cycle changed; wrong `opened_at` / `due` / `clock` | oc/take | sdk/model | e2e/uc2 |
| SM-T08 | Open fee: `protocol_fee > 0` requires a treasury output with ≥ fee of the principal, tagged with the id (presets: fee 0, no output) | fee > 0 and no or short treasury output | oc/take | sdk/model | — |
| SM-T09 | Principal and borrower token may go to any address | — (positive only: Take to a third address passes) | oc/take | sdk/model | dn/flows |

### Repay, SM-R

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-R01 | Spends `Active` with `due = Some(d)` | Repay on Offer, Ended; Renewable with `due = None` | oc/repay | sdk/model | e2e/uc6 |
| SM-R02 | `lower >= d - repay_window_ms` and `upper <= d + grace_ms` | lower 1 ms early; upper 1 ms late; infinite bounds | oc/repay | sdk/model | e2e/uc4 |
| SM-R03 | Burns exactly −1 borrower token of the Active's `cycle`; nothing else under the policy | no burn; burn of another cycle's name; burn of the state or lender token | oc/repay | sdk/model | dn/neg |
| SM-R04 | `KeepLending { until }` and `upper < until`: output `Offer { terms, cycle + 1, expires_at: until }` at the enterprise address, value state + `principal_amount` + reserve | wrong cycle; wrong `expires_at`; principal short; Ended instead; output at the base address | oc/repay | sdk/model | e2e/uc5 |
| SM-R05 | Otherwise with `proceeds_to = Some(a)`: an output to `a` with ≥ `principal_amount` of the principal, only principal + ADA, tagged with the id; position `Ended { Nothing }` holding state + reserve | untagged; short; foreign token in the payout; principal also kept at the position | oc/repay | sdk/model | e2e/uc4 |
| SM-R06 | Otherwise: `Ended { Proceeds }` holding state + principal + reserve at the base address | principal short; holds ≠ Proceeds | oc/repay | sdk/model | e2e/uc4 |
| SM-R07 | The tx delegates the stake script's vote to `AlwaysAbstain` | missing cert; vote to a DRep | oc/repay | sdk/model | dn/neg |
| SM-R08 | Collateral leaves to any address | — (positive: collateral to a third address passes) | oc/repay | sdk/model | e2e/uc4 |

### ClaimDefault, SM-D

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-D01 | Spends `Active` with `due = Some(d)` and `lower >= d + grace_ms` | 1 ms before; `due = None`; Offer or Ended | oc/claim | sdk/model | e2e/uc7 |
| SM-D02 | `proceeds_to = None`: lender token present; `Ended { Collateral }` holding state + collateral + reserve | no lender token; collateral short; holds wrong | oc/claim | sdk/model | e2e/uc7 |
| SM-D03 | `proceeds_to = Some(a)`: anyone; output to `a` with ≥ `collateral_lovelace`, ADA only, tagged; `Ended { Nothing }` holding state + reserve | untagged; short; foreign token in the payout | oc/claim | sdk/model | e2e/uc7 |
| SM-D04 | Nothing minted or burned (the borrower token stays, inert) | any mint or burn under the policy | oc/claim | sdk/model | e2e/uc7 |

### GiveNotice, SM-N

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-N01 | Spends `Active`, `end = Renewable`, `due = None` | PayBack or KeepLending; `due` already set (NP-09); Offer, Ended | oc/notice | sdk/model | e2e/uc6 |
| SM-N02 | Lender token or the current cycle's borrower token present | neither; an earlier cycle's borrower token | oc/notice | sdk/model | e2e/uc6 |
| SM-N03 | Output at the same address, same value, datum equal except `due = Some(opened_at + k × term_ms)` with the least `k >= 1` such that it is `>= upper + clock.notice_ms` | wrong k (one period early or late); any other field changed (NP-08); value changed | oc/notice, oc/props | sdk/model | e2e/edge (EC-06) |

### SetPayouts, SM-P

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-P01 | Lender token present | no lender token; borrower token only | oc/payouts | sdk/model | e2e/uc3 |
| SM-P02 | From Offer, Active or Ended: same address, same value, datum equal except `terms.rewards_to` and `terms.proceeds_to` | any other field, constructor, cycle or collateral changed (NP-08); value or address changed | oc/payouts | sdk/model | e2e/uc3 |
| SM-P03 | Each new `Some(a)` is payable and not the loan script | unpayable address; the loan script | oc/payouts | sdk/model | dn/neg |
| SM-P04 | On an Active with `due = Some(d)`: finite upper bound `<= d - repay_window_ms` (security review SEC-01: no repayment griefing); Offer, Ended and a Renewable Active with `due = None` need no range | upper bound one ms into the window; in grace; no upper bound; unchanged datum inside the window | oc/payouts, oc/security | sdk/model; the backend `actions` (`backend/test/rules.test.ts`) and the app's Change payouts button (`frontend/src/lib/position.test.ts`) leave it out from the window on | dn/neg |

### Close, SM-X

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-X01 | Spends `Offer` or `Ended` | Close on Active | oc/close | sdk/model | e2e/uc8 |
| SM-X02 | Lender token present; burns exactly −1 state and −1 lender | no lender token; state token kept (an output at the script); only one of the two burned | oc/close | sdk/model | e2e/uc8 |
| SM-X03 | The tx deregisters this position's stake script (`UnregisterCredential(Script(stake_hash))`) | no deregistration; another script's | oc/close | sdk/model | e2e/uc8 |
| SM-X04 | The whole value goes anywhere | — (positive: everything to a third address passes) | oc/close | sdk/model | dn/flows |

### General, SM-G

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-G01 | A transaction spends at most one input at the loan payment credential | two positions in one tx | oc/general | sdk/model | dn/neg |
| SM-G02 | A spend fails unless the input holds exactly one state token of the policy (value sent to the script without one is unspendable) | spending a stray UTxO at the script | oc/general | — | dn/neg |
| SM-G03 | `ByPosition` mint passes only when a position UTxO is spent in the tx | mint or burn under the policy with no position spent | oc/mint | — | dn/neg |
| SM-G04 | Spend without an inline `PositionDatum` fails | no datum; datum hash; malformed datum | oc/general | sdk/codec | — |
| SM-G05 | Pause blocks only Create and Take (see EC-13) | — | oc/general | sdk/model | dn/flows |
| SM-G06 | Token names and ids match the SDK byte for byte (shared vectors) | — | oc/general | sdk/codec | — |
| SM-G07 | Properties: for any admitted Settings and terms, a loan opened at `t` has `opened_at < due - window < due < due + grace`; claim and repay windows never overlap and leave no gap | — | oc/props | sdk/model | — |

## 4. Stake script, price record, Settings

### Stake script, SM-S (spec 4.2)

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-S01 | Register (Conway cert with deposit): the lender token of this position is minted in the tx | no lender token; a lender token of another position; the borrower token instead | oc/stake-register | sdk/stake | e2e/uc1 |
| SM-S02 | Pool delegation: lender token present (input or minted) | borrower token only; none | oc/stake-delegate | sdk/stake | dn/flows (the app has no pool picker) |
| SM-S03 | Vote delegation: the current borrower token present, the name computed from the Active datum found in the tx's outputs (Take) or reference inputs (later) | lender token only; an earlier cycle's borrower token; no Active found | oc/stake-delegate | sdk/stake | dn/flows (the app shows no voting) |
| SM-S04 | Vote to `AlwaysAbstain` when a borrower token of this position is burned in the tx (Repay) | abstain with no burn by a non-holder; a burn plus a vote to a DRep | oc/stake-delegate | sdk/stake | e2e/uc4 |
| SM-S05 | Combined pool + vote certificate: both rules | only one side present | oc/stake-delegate | sdk/stake | dn/flows |
| SM-S06 | Withdraw, `rewards_to = None`: lender token present; the position UTxO is a reference input or spent | no lender token; position absent | oc/stake-withdraw | sdk/stake | e2e/uc3 |
| SM-S07 | Withdraw, `rewards_to = Some(a)`: anyone; an output to `a` with ≥ `amount − treasury minimum`, tagged with the id | payee short; untagged | oc/stake-withdraw | sdk/stake | dn/flows |
| SM-S08 | Treasury: an output at Settings `treasury_address` with ≥ `ceil(amount × treasury_share_bps / 10000)` lovelace, tagged with the stake script hash; Settings authentic; none needed when that is 0 | no output; 1 lovelace short; untagged; wrong address; fake Settings | oc/stake-withdraw | sdk/stake | e2e/uc3 |
| SM-S09 | Deregister: lender token present and the state token burned in the tx | no burn; borrower token | oc/stake-deregister | sdk/stake | e2e/uc8 |
| SM-S10 | Any other certificate refused (pool registration or retirement, DRep or committee certs, a vote-carrying registration from Create) | each kind | oc/stake-register | — | dn/neg |
| SM-S11 | Payee and treasury outputs of a withdrawal count only when they hold only ADA, as the loan's payouts do; otherwise anyone withdrawing to `rewards_to` could attach foreign tokens to the payee's output (review 2, item 3) | a foreign token on the payee output; on the treasury output | oc/stake-withdraw | sdk/stake | — |

### Price record and admin, SM-PR (spec 4.3)

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-PR01 | The price instance admits only a `PriceRecord` with `num > 0`, `den > 0`, `as_of >= 0` | other shape; zero or negative values | oc/price | sdk/model | — |
| SM-PR02 | Propose and apply need the admin (`Script(admin)` withdraw-zero); apply only at or after `next_apply` | no admin withdrawal; apply early | oc/price | sdk/model | dn/flows |
| SM-PR03 | Admin withdraw: `members_signed(members, threshold, extra_signatories)`; admin publish: registration only | threshold − 1 signatures; a non-member; deregistration | oc/admin | — | dn/neg |
| SM-PR04 | Backend updater proposes then applies when the median of ≥ 2 sources moves > 0.5% or every refresh | one source only; no move and not due | — | `off-chain/src/deploy/price.test.ts` (updatePriceOnce) | dn/flows |
| SM-PR05 | The price record has its own admin (`priceAdmin`, members from `PRICE_SIGNER_MNEMONIC`), never a protocol admin member: price propose / apply spend its withdraw-zero, the backend's updater signs with that key only (no fallback to the deployer key). Testnet deploys apply Settings changes after 1 day and prices after 5 min; the devnet at once (review 2, item 2) | a price proposal approved by the protocol admin's withdraw-zero and key; the backend or the demo signing prices with the deployer key | — (deploy parameters) | sdk/model, `off-chain/src/deploy/keygen.test.ts`, `backend/test/config.test.ts`, `demo/src/chain.test.ts` | dn/neg |

### Settings, SM-ST (spec 4.4)

| Id | Rule (passes) | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-ST01 | Stage 1 ranges hold (existing tests in `validators/settings.ak`) | existing failing tests | oc/settings | — | — |
| SM-ST02 | v1 ranges: `10000 <= min_ratio_bps <= max_ratio_bps`; `price_nft` well formed; `max_price_age_ms > 0`; positive fractions, `min_price <= max_price`; `notice_ms >= 60000` (review 2, item 3: notice 0 with grace 0 let a lender give notice and claim a slot later; `grace_ms >= 0` stays admissible); `0 <= treasury_share_bps <= 2000` (review 2, item 2: at most 20%, since the stake script reads the share at withdrawal time) | each bound broken by one; notice 0 with grace 0; a share of 10000 | oc/settings | sdk/codec | — |
| SM-ST03 | The devnet, preview and preprod values of INTERFACES.md section 6 are admissible | — | oc/settings | sdk/model | — |
| SM-ST04 | The Settings instance is never closed and its NFT never burned: `validators/settings.ak` refuses the library's `Close` (spend) and `Burn` (mint) redeemers. Without Settings every non-zero reward withdrawal fails and closing a position needs a zero balance, so lender funds would be stuck (review 2, item 2) | the admin's Close (which the library alone accepts); the admin's Burn | oc/settings | — | — |

## 5. Never possible, NP-*

Spec 4.1 "Never possible" (NP-01 to NP-12), plus the stake and price negatives that are absolute (NP-13 to NP-19). Each must be a failing test in every listed layer.

| Id | Never possible | Covered by | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| NP-01 | A second state token (at Create, Take, Repay, or minted later) | SM-C01, SM-T06, SM-G03 | oc/create, oc/take, oc/mint | sdk/model | dn/neg |
| NP-02 | An Active without a borrower token minted for its cycle | SM-T06 | oc/take | sdk/model | dn/neg |
| NP-03 | Repaying outside the repay window | SM-R02 | oc/repay | sdk/model | e2e/uc4 |
| NP-04 | Repaying without burning the right borrower token | SM-R03 | oc/repay | sdk/model | dn/neg |
| NP-05 | Repaying with a borrower token of an earlier cycle | SM-R03, EC-12 | oc/repay | sdk/model | e2e/uc5 |
| NP-06 | Claiming before `due + grace` | SM-D01 | oc/claim | sdk/model | e2e/uc7 |
| NP-07 | Claiming a Renewable loan with `due = None` | SM-D01 | oc/claim | sdk/model | e2e/uc6 |
| NP-08 | Changing terms (other than the two payout fields), cycle or collateral on SetPayouts or GiveNotice | SM-N03, SM-P02 | oc/notice, oc/payouts, oc/props | sdk/model | dn/neg |
| NP-09 | Giving notice twice | SM-N01 | oc/notice | sdk/model | e2e/uc6 |
| NP-10 | KeepLending reposting after `until` (upper ≥ until must end, not repost) | SM-R04, EC-07 | oc/repay | sdk/model | e2e/edge |
| NP-11 | Any action producing value at the script other than the state token, the principal asset and lovelace | SM-C02, SM-T07, SM-R04..06, SM-D02..03, SM-N03, SM-P02 | every oc/* transition file | sdk/model | dn/neg |
| NP-12 | A reference script on the position UTxO | SM-C02 and every continuing output | every oc/* transition file | sdk/model | dn/neg |
| NP-13 | A payout or treasury output counted for two positions (tags; one position per tx; two withdrawals in one tx each need their own tagged outputs) | SM-G01, SM-R05, SM-D03, SM-S07, SM-S08 | oc/general, oc/stake-withdraw | sdk/stake | dn/neg |
| NP-14 | The lender side changing the vote | SM-S03 | oc/stake-delegate | sdk/stake | dn/neg |
| NP-15 | The borrower side changing the pool, withdrawing (`rewards_to = None`) or deregistering | SM-S02, SM-S06, SM-S09 | oc/stake-delegate, oc/stake-withdraw, oc/stake-deregister | sdk/stake | dn/neg |
| NP-16 | Deregistering the stake script while the position exists | SM-S09 | oc/stake-deregister | sdk/stake | dn/neg |
| NP-17 | A reward withdrawal without the treasury share | SM-S08 | oc/stake-withdraw | sdk/stake | dn/neg |
| NP-18 | Taking an offer against a price record without the `price_nft` | SM-T04 | oc/take | sdk/model | dn/neg |
| NP-19 | The Settings admin changing a running loan's dates (window, grace, notice are copied into `clock`) | SM-T07, SM-R02, SM-N03 | oc/repay, oc/notice | sdk/model | — |
| NP-20 | Acting on one position (any action, or transferring one side) moving, burning, locking or re-minting another position token the same wallet holds: other loans' tokens, the other side of the same loan, several tokens in one UTxO | the exact mint / burn of every action, `output: tokens` / `same value` / `create: Offer tokens` on the position output; the SDK returns every untouched token as change | oc/attacks | sdk/holdings | — |

## 6. Edge cases, EC-*

Spec section 10, "Edge cases that must each have a test".

| Id | Edge case | Expected | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| EC-01 | Price stale | Take fails; SDK `price-stale` with `retryAt`; UI "retry in a minute"; passes again after the updater runs | oc/take | sdk/model | e2e/edge |
| EC-02 | Price out of bounds (below `min_price`, above `max_price`) | Take fails; SDK `price-out-of-bounds` | oc/take | sdk/model | dn/neg |
| EC-03 | Two borrowers race for one offer | the first confirms; the second is refused by the node (input spent); SDK of the second answers `gone`; UI "taken by someone else" | — | sdk/model | e2e/edge |
| EC-04 | Repay in the last slot of the window (`upper = due + grace`) | passes; one slot later fails | oc/repay | sdk/model | dn/flows |
| EC-05 | Claim in the first slot after grace (`lower = due + grace`) | passes; one slot earlier fails | oc/claim | sdk/model | dn/flows |
| EC-06 | Renewable, notice given 1 ms too late for a period end | `due` lands on the next period end | oc/notice | sdk/model | e2e/edge |
| EC-07 | KeepLending where `until` falls inside the repay window | repay with `upper < until` reposts; with `upper >= until` ends (Ended) | oc/repay | sdk/model | e2e/edge |
| EC-08 | Tiny rewards below 1 ADA | on-chain minimum is `ceil(10%)`; the SDK pays the treasury 1 ADA and the lender side covers the difference; withdraw of 0 needs no treasury output | oc/stake-withdraw | sdk/stake | dn/flows |
| EC-09 | Withdrawing twice in one epoch | the second withdraws 0 (or the new balance) and still passes the rules; no double treasury charge | oc/stake-withdraw | sdk/stake | dn/flows |
| EC-10 | A reward withdrawal and a Close in one tx | passes (the position is spent, not referenced); Close always withdraws the whole balance before deregistering | oc/close, oc/stake-withdraw | sdk/model | e2e/uc8 |
| EC-11 | Lender token transferred mid-loan; the new holder withdraws and claims | the new holder can; the old holder cannot | oc/claim, oc/stake-withdraw | sdk/model | e2e/uc9 |
| EC-12 | An old borrower token tries to repay a later cycle (KeepLending repost, taken again) | fails | oc/repay | sdk/model | e2e/uc5 |
| EC-13 | Settings paused during each state | Create and Take fail; Repay, ClaimDefault, GiveNotice, SetPayouts, Close, withdraw, pool and vote changes pass | oc/general | sdk/model | dn/flows |

## 7. Use cases end to end

Each UC of spec section 10 is one Playwright spec on the running v1 demo (`demo/e2e/ucN-*.spec.ts`) and one `describe` in `sdk/model` and `dn/flows`. The spec covers what the user sees at each step, the transaction, and the state after.

| UC | Flow | e2e file | Key checks |
|---|---|---|---|
| UC1 | Lender posts an offer | `uc1-offer.spec.ts` | "Offer live. Waiting for a borrower."; offer in the book with risk badge; Portfolio lender card; stake account registered and delegated (SM-C*, SM-S01) |
| UC2 | Borrower takes an offer | `uc2-take.spec.ts` | pre-sign summary line (lock X, get Y, repay Y by D, no interest, no liquidation); no vote in the UI and no vote certificate from the app's Take; "Loan open. Repay Y between D-w and D+g."; borrower card (SM-T*) |
| UC3 | During the loan | `uc3-during.spec.ts` | rewards appear (~4 devnet epochs); lender withdraws with 10% to the treasury; SetPayouts (SM-P*, SM-S06, SM-S08). Pool and vote are not in the app (owner decision, 12 Dec): SM-S02 / SM-S03 in dn/flows |
| UC4 | Repay, Pay back | `uc4-repay.spec.ts` | "Repayment opens on [date]" before the window; repay inside; Ended(Proceeds) then Close; `proceeds_to = Some(a)` variant pays `a` (SM-R*) |
| UC5 | Repay with Keep lending until U | `uc5-keep-lending.spec.ts` | "Repaid and reposted. Waiting for the next borrower."; new cycle priced at the new price |
| UC6 | Renewable | `uc6-renewable.spec.ts` | "Renews on [period end]; give notice by [...]"; no repay without notice; notice by either side; then UC4 (SM-N*, NP-07, NP-09) |
| UC7 | Default | `uc7-default.spec.ts` | after grace the lender claims; borrower card says it plainly; orphaned borrower token inert (SM-D*) |
| UC8 | Close | `uc8-close.spec.ts` | from Offer (cancel) and from Ended; rewards withdrawn with treasury share; deposit back (SM-X*, SM-S09, EC-10) |
| UC9 | Transfer a side | `uc9-transfer.spec.ts` | the new holder acts at once; the old one cannot; warning about custom payouts (EC-11) |
| UC10 | Protocol operations | `dn/flows` (no UI) | price propose and apply; pause blocks only Create and Take (SM-PR*, EC-13) |

## 8. Lessons from the vote trial (`trial/vote-split`)

Branch `trial/vote-split`, files `trial/vote-split/validators/vote_split.ak`, `lib.ts`, `trial.ts`, `results.jsonl` (39 recorded steps on the shared devnet, 12 Dec 2026). The trial proved one script stake credential can split powers between two parties and a treasury, first with signatures (`vote_split`) and then with tokens in the transaction's inputs (`vote_split_token`, the v1 model).

What it proved (all on the node, not only in local evaluation):

1. **Token-held powers work.** Register, pool delegation, vote delegation and withdrawal each passed with the right token in an input and were refused by the node with the wrong token or none (steps 7, 7n). v1 reuses the `powers(certificate)` split: register / deregister / pool = lender side, vote = borrower side, combined `DelegateBoth` = both, `RegisterAndDelegateCredential` with a vote = both.
2. **Combined certificate.** `DelegateBoth` (pool + vote in one cert) passed only with both parties and failed with either alone (step "combined cert 10"). MeshJS 2.0.1 has no builder method for it: push `{ type: "ScriptCertificate", certType: { type: "StakeAndVoteDelegation", stakeKeyAddress, poolKeyHash, drep }, redeemer, scriptSource }` into `tx.meshTxBuilderBody.certificates` by hand.
3. **Vote targets.** `AlwaysAbstain`, `AlwaysNoConfidence` and a registered key DRep all delegated (steps 3a to 3c). Registering a DRep needs the DRep key's witness: `wallet.signTxWitnesses(tx, [paymentKeyHash, drepKeyHash])` then `cst.addVKeyWitnessSetToTransaction`.
4. **A script stake credential withdraws without any vote delegation** (step 6c: "withdraw from an account that never delegated its vote" passed; a 0 withdrawal before any vote also passed). The Plomin rule (a key credential must delegate its vote before withdrawing) does not block script credentials. v1 relies on this: a lender can withdraw before the borrower ever picks a DRep, and an Offer's account (no borrower yet) can still be withdrawn at Close.
5. **Treasury split.** "≥ 10% of the withdrawal, rounded up" held on the node: no treasury output and one lovelace short were refused, exact 10% passed (step 6). The share was summed over outputs at the treasury address; v1 adds the stake-hash tag so one output cannot count for two positions (NP-13). When 10% is under min-ADA, pay 1 ADA (`share = max(ceil(10%), 1 ADA)` in the trial's `trial.ts`).
6. **Deregistration** by the lender passed; by the borrower alone the node refused it (steps 1, 1n). v1 tightens it to "lender token present and state token burned".
7. **Reward timing.** Collateral funded in epoch 69 earned its first rewards in epoch 73 (60 s epochs): plan e2e waits of about 4 to 5 minutes before the first withdrawal; on mainnet about 20 days.
8. **Costs** (for budgets and fee estimates): token-variant certs used 51,742 to 61,656 mem / 15.0M to 17.6M steps; token-variant withdraw 81,026 mem / 29.5M steps; fees about 0.23 ADA per transaction at 1.4 to 1.6 kB. v1's stake script adds a Settings read and a position lookup, so expect roughly double; still far from limits.
9. **Test method worth copying.** Each negative was tried twice: local evaluation (`evaluate: true`, fails at build) and the node itself with declared units (`evaluator: null`, fails at submit with `ValidationTagMismatch`). `dn/neg` uses the same method so a client-side check can never mask a missing on-chain rule.
10. **Devnet hygiene.** The trial used fresh wallets (mnemonics in a gitignored state file), topped up through `http://localhost:10000/local-cluster/api/addresses/topup`, and never restarted the devnet. Streams do the same.

## Attacks by mutation, SEC-*

`oc/attacks` = `on-chain/lib/yieldloan/tests/attacks.ak`. Each valid transaction of `fixtures.ak` (Create, Take, Repay with proceeds / payout / repost, ClaimDefault keep / payout, GiveNotice, SetPayouts, Close) passes first (`sec_valid_fixtures_pass`); each attack then edits one part of it and every edited transaction must be rejected. The test names below drop the `sec_NN_` prefix and the `_fails` suffix. SEC-01 is the SetPayouts griefing fix (SM-P04, `oc/security`).

| Id | Attack | Expected result | Tests (`oc/attacks` unless named) |
|---|---|---|---|
| SEC-02 | Value short by one (lovelace or principal unit) on the position output or the tagged payout | rejected: `output: tokens` / `output: lovelace`, `create: min_reserve`, `repay: payout`, `claim: payout`, `same value` | `create_offer_principal_short_by_one`, `create_offer_reserve_short_by_one`, `take_collateral_short_by_one`, `repay_proceeds_short_by_one`, `repay_payout_short_by_one`, `repay_repost_short_by_one`, `claim_keep_collateral_short_by_one`, `claim_payout_short_by_one`, `notice_value_short_by_one`, `payouts_value_short_by_one`; stake: `sm_s07_the_payee_one_lovelace_short_fails`, `sm_s08_a_share_one_lovelace_short_fails` |
| SEC-03 | Payout redirected to a third party, or the position output moved to another stake credential | rejected: `repay: payout`, `claim: payout`, `output: address`, `same address`, `create: Offer address` | `repay_payout_redirected`, `claim_payout_redirected`, `take_restaked`, `repay_proceeds_restaked`, `claim_keep_restaked`, `notice_restaked`, `payouts_restaked`, `create_offer_staked`; stake: `sm_s07_paying_another_address_fails`, `sm_s08_a_treasury_output_at_another_address_fails` |
| SEC-04 | Double satisfaction: a second position spent in the same transaction, so one payout or output would count for both | rejected: `position: one position` (SM-G01); stake withdrawals: each payout is tagged with its position id (NP-13) | `repay_payout_for_two_positions`, `claim_payout_for_two_positions`, `take_two_offers_one_active`, `repay_two_loans_one_ended`; stake: `np_13_two_withdrawals_sharing_one_treasury_output_fail`, `np_13_a_withdrawal_next_to_a_repay_fails` |
| SEC-05 | Junk tokens on the position output or the payout (locking the script, pushing tokens on the payee) | rejected: `output: tokens`, `create: Offer tokens`, `same value`, `repay: payout`, `claim: payout` | `create_offer_with_junk`, `take_with_junk`, `repay_proceeds_with_junk`, `repay_payout_with_junk_on_the_payout`, `repay_repost_with_junk`, `claim_keep_with_junk`, `claim_payout_with_junk_on_the_payout`, `notice_with_junk`, `payouts_with_junk`; stake: `sm_s11_review2_a_foreign_token_on_the_payee_output_fails` |
| SEC-06 | A dust output left at the loan script beside the position | rejected: `position: one output` (NP-11), `close: nothing stays at the loan script` | `create_with_dust`, `take_with_dust`, `repay_with_dust`, `repay_repost_with_dust`, `claim_with_dust`, `notice_with_dust`, `payouts_with_dust`, `close_with_dust` |
| SEC-07 | Oversized datum of another shape at the script (a 3.2 kB list), or an Offer datum with an extra field | rejected: the datum decode (`expect ... : PositionDatum`) or `output: datum` | `create_oversized_datum`, `create_offer_datum_with_an_extra_field`, `take_oversized_datum`, `repay_oversized_datum`, `claim_oversized_datum`, `notice_oversized_datum`, `payouts_oversized_datum` |
| SEC-08 | Missing signer: the token that authorises the side is not spent (the protocol authorises by token, not key), the seed not spent, an admin member's signature missing | rejected: `... the lender token is present`, `notice: holder absent`, `create: the seed is spent`, admin threshold. Repay needs the borrower token only through its burn (the ledger refuses a burn of a token the inputs do not hold); Take and Create are open to anyone by design | `create_without_spending_the_seed`, `claim_keep_without_the_lender_token`, `notice_without_a_holder`, `payouts_without_the_lender_token`, `close_without_the_lender_token`, `admin_without_a_member_signature` (and `admin_with_the_member_signature_passes`) |
| SEC-09 | Validity range shifted by one ms (finer than a slot) past a bound | rejected: `take: range too wide`, `take: before expires_at`, `price: observed in the future`, `repay: inside the repay window`, `claim: at or after due + grace`, `notice: validity range at most one term`, `notice: only due changes`; the bound itself passes | `take_range_one_ms_too_wide` (`take_range_exactly_max_validity_passes`), `take_upper_one_ms_past_expires_at` (`take_upper_at_expires_at_passes`), `take_lower_one_ms_before_the_price`, `repay_one_ms_before_the_window`, `repay_one_ms_past_grace`, `claim_one_ms_early`, `notice_range_one_ms_wider_than_a_term`, `notice_upper_one_ms_later_moves_due`; SetPayouts: `oc/security` |
| SEC-10 | Unbounded validity range (open lower or upper) | rejected: `... finite lower` / `... finite upper` | `take_open_upper`, `take_open_lower`, `repay_open_upper`, `repay_open_lower`, `claim_open_lower`, `notice_open_upper`, `notice_open_lower`; SetPayouts on Active: `oc/security` |
| SEC-11 | The spent position's datum swapped for another state's, or held as a hash | rejected: `... the position is not ...`, `notice: notice was already given`, `close: an Active loan cannot be closed`, `position: the datum is inline` | `take_on_an_active`, `repay_on_an_offer`, `claim_on_an_ended`, `notice_on_a_dated_loan`, `close_on_an_active`, `repay_a_datum_hash_input` |
| SEC-12 | The output datum swapped for another well-formed datum (wrong cycle, holding, due date, state) | rejected: `output: datum`, `notice: only due changes`, `payouts: only payouts` | `take_output_of_cycle_1`, `repay_proceeds_output_says_collateral`, `repay_payout_output_says_proceeds`, `repay_repost_output_keeps_the_cycle`, `claim_keep_output_says_nothing`, `notice_output_due_one_period_later`, `payouts_output_back_to_an_active` |
| SEC-13 | One extra token minted under the loan policy | rejected: `... exact mint` / `exact burn`, `... nothing minted or burned`, `payouts: no mint`, `mint: ByPosition needs a spent position` | `create_with_an_extra_mint`, `take_with_an_extra_mint`, `repay_with_an_extra_mint`, `claim_with_an_extra_mint`, `notice_with_an_extra_mint`, `payouts_with_an_extra_mint`, `close_with_an_extra_mint`, `by_position_without_a_position` |
| SEC-14 | Another UTxO at the loan script spent in the same transaction | rejected: `position: one position` (SM-G01) | `take_with_another_script_input`, `repay_with_another_script_input`, `claim_with_another_script_input`, `notice_with_another_script_input`, `payouts_with_another_script_input`, `close_with_another_script_input` |

No attack passed: the hardening run of 13 Dec 2026 found no hole in the loan validator through these edits.
