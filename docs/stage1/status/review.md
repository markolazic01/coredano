# Status: review

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## F3 fixes for the s1/demo review

Each fix has a test that failed before it.

- H1, preprod builds need `/scripts/{hash}`: fixed in 201c9bc. The proxy now allows `/scripts/{hash}` and `/scripts/{hash}/cbor|json`. An SDK test runs Mesh's fetcher against a Blockfrost-shaped fixture and pins the paths it requests.
- H2, preprod env keys: fixed in 000afdc. If INDEXER_URL is blank and a project id is set, both the backend and deploy use Blockfrost preprod. Deploy sends the project id header when both keys are set. DEMO.md is corrected.
- M1, expired offers missing from My loans: fixed in 7b0a645. `GET /api/offers?lender=<address>` returns the lender's open offers, including expired ones, matched by payment credential. MyLoans uses it.
- M2, concurrent faucet requests: fixed in 2279169. Faucet calls go through a single-flight queue, and a failed call gives its rate-limit slots back.
- L2, signing summary: partly fixed in e30fb7b. Accept shows the repay-from and repay-before dates, and claim and cancel mention the ADA reserve. The summary still comes from the view, not the decoded transaction.
- L4, unknown spender recorded as a claim: partly fixed in 7595842. After default_from the indexer retries instead of guessing. There is still no payout-tag lookup, so a spender that Yaci never returns leaves the loan "claimable".
- L5, rate limits: partly fixed in 817bcb9. The limiter's map is hard-capped, and IPv6 peers are keyed by /64. No TRUST_PROXY setting: a hosted deploy behind a proxy still shares one key.
- L6, stake as a string: fixed in 6f1ee04. The schema accepts only a Credential, and the dead branches are removed.
- L1, INTERFACES.md preprod repay and grace: not fixed (doc). Proposed INTERFACES.md change: "preprod repay window 7 d and grace 3 d, fixed (not scaled per term); termOptions offers 30/60/90 d".
- L3, openedAt uses today's grace: not fixed. The formula is exact while grace is unchanged, and the accept block time is only approximate. The real fix is to snapshot grace into the datum, which is already listed as open.

Interface notes (proposed for INTERFACES.md section 4):
- `GET /api/offers` takes an optional `lender=<bech32>` (own offers, expired ones included).
- The INDEXER_URL row says: "blank on preprod with BLOCKFROST_PROJECT_ID means Blockfrost preprod".

Gate: root `just check` passes (`no leaks found`, semgrep clean, `✓ check passed`). On a fresh `just demo`, `just e2e` passed 9 of 9 in 5.2 min. The demo is left running at http://localhost:5173.

## State-machine gaps on s1/v2

Branch `s1/v2` = `s1/demo` + `stage1/base` (5461190; fuzz v3.0.0, validator hashes unchanged). No per-gap fix branches were produced for this run, so only the fixes below landed. The maps are in `docs/stage1/STATE_MACHINES.md`. Gap ids are those of the state review (62 ids).

Fixed:
- IDX-2 silent upstreams hang the indexer and price callers: fixed in b7dd7c1 (chain 30 s, proxy 30 s, CoinGecko 15 s timeouts; tests with a never-answering fetch).
- SUB-1 bare-text submit hash read as a failure: fixed in b7dd7c1.
- SUB-2 chain proxy answers 500 when the indexer is down: fixed in b7dd7c1 (503 `chain_unavailable`).
- API-2, LC-16 expired offers counted in `/api/stats`: fixed in b7dd7c1.
- LC-07 preprod terms shorter than the 7-day repay window: fixed in 1f6ef31 (preprod terms 14 d to 365 d; devnet minimum 2 min, so its 1-min window opens after the loan). INTERFACES.md still promises scaling: see the proposal below.
- FORM-3 no term inside the Settings bounds: fixed for every shipped Settings in 1f6ef31 (the frontend still has no empty-list guard if Settings change).
- LC-01 expired offers invisible to their lender: fixed earlier in 7b0a645.
- FAU-1, FAU-3 faucet quota kept on failure, concurrent faucet builds: fixed earlier in 2279169.
- DEMO-1 no `just demo` / `demo-down`: fixed earlier in 300c0b1 (port check first).

Partly fixed:
- LC-06 Active born inside its repay window: the deployed Settings satisfy `repay_window < min_duration` and a test pins it (1f6ef31). Not fixed on-chain: no accept-time or Settings-validator range check (needs a validator change, a new blueprint and a redeploy).
- IDX-3, LC-05 invented close at tip time with txHash "": after default_from the indexer retries instead of guessing (7595842); before it, the fallback remains.

Not fixed (no fix branch in this run; each needs its owner's change):
- Frontend, to be done in the V2 frontend rewrite: TX-1, TX-2, TX-3, TX-4, TX-5, TX-6, ERR-1, FORM-1, FORM-2, FORM-4, LOAN-1, LOAN-2, WAL-1, WAL-2, WAL-3, WAL-4, WAL-5, WAL-6, DATA-1, DATA-2, DATA-3, ROUTE-1, ROUTE-2, SUB-3, LC-10. The decided designs for TX-4, FORM-2, FORM-4, WAL-2, ROUTE-2 and SUB-3 are recorded with the review.
- Backend: IDX-1 and LC-04 (devnet loans with an unseen lender stake; needs an asset-based lookup), API-1 (health with indexer state; an interface change), IDX-4, IDX-5, IDX-6, IDX-7, IDX-8, JOB-1, PRICE-1 (staleness flag; interface change), PRICE-2, LC-03, LC-08, LC-09 (offer status; interface change), LC-13, LC-15 (live Settings in `/api/config`).
- Off-chain: FAU-2 (devnet deployer top-up), LC-02 (spent Settings/position refs), LC-11, LC-12 (validity edges), LC-14 (offer born expired, also on-chain).
- Demo: DEMO-2 (setup not idempotent), DEMO-3 (misreported cause).

Interface notes from frontend.md and the V2 UX spec, applied:
- Longer terms: preprod Settings now allow 14 d to 365 d, so 1/3/6/12-month chips fit (1f6ef31). The demo seeds a 365-day offer per lender.
- Fillability: `params.maxValidityMs` is in the deployment file and `/api/config` (1f6ef31), so the frontend can test `now + maxValidityMs <= expiresAt`. Paused is still not served (LC-15). Balance and collateral-UTxO checks are wallet-side.
- `GET /api/positions/:name` keeps answering after a position closes (closed rows stay in the store), as D5 assumed.
- `protocolFee` mirrored in the frontend (D5): unchanged, frontend work.

Proposed INTERFACES.md changes (section 2 and 4):
- Preprod params: "minimum term 14 days, maximum 365 days; repay window 7 days and grace 3 days, fixed". Drop "scaled down for terms under 14 days". Devnet minimum term 2 minutes.
- `params.maxValidityMs` (optional number): widest accept validity range.
- `GET /api/stats` `offeredPrincipal` excludes expired offers. `/api/chain/*` answers 503 `chain_unavailable` when the indexer is unreachable.
