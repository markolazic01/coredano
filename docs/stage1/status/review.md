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
