# Status: sdk

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## B1 · done
Lint/format/typecheck/coverage/audit gate and `check` target; gift-card example removed; off-chain/AGENTS.md. `undici` overridden to 6.29.2 (high advisory via @fastify/busboy).

## B2 · done
`encodeLoanTerms`, Position/Settings codecs, redeemers, `positionName` (matches the 3 Aiken vectors), defensive `decodePosition`, `protocolFee`, `termsForLoanSize`.

## B3 · done
Five builders on Mesh `TxBuilder`; script from the reference UTxO only; Settings read and NFT-checked through the fetcher; slot-rounded validity. Unit tests run Mesh's local evaluator over the always-succeeds stand-in.

## B4 · done
`deploy(network)`, `faucet()`, `keygen`. Settings = ContractsLibrary `reference_mint/spend` wrapped in `off-chain/settings/` (Aiken, compiled `plutus.json` committed). tUSDC = native `sig` policy of the deployer key. Ran on Yaci.

## B5 · done
`just integration` on Yaci: repay, claim-default and cancel lifecycles green against the always-succeeds stand-in (A's handlers not on this branch). `YIELDLOAN_REAL_VALIDATOR=1` runs the blueprint; that case is skipped with the reason until A merges.

`just check` (off-chain) tail:
```
Lines        : 97.82% ( 225/230 )
npm audit --omit=dev --audit-level=high
found 0 vulnerabilities
```
Root `just check`: off-chain green, gitleaks clean, semgrep clean when run alone; the recipe itself exits 1 after gitleaks: under `set -e`, `existing=$(for d in ...; do [ -d "$d/src" ] && echo "$d"; done)` fails whenever the last dir (frontend/src) is missing. Coordinator: append `|| true` or use `if`.

### Interface notes (proposed, additive)
- `YieldLoanContext.networkConfig?: NetworkConfig` (tests; else preprod by name, devnet from `/genesis`).
- Position builders take `now?: number` (tests). Builders also export `build*Tx` returning Mesh `BuiltTx`.
- Accept fee, `max_validity_ms`, treasury and pause are read from the Settings datum, not `deployment.params`.
- Accept's validity ends at most 2 min ahead, so `opened_at` is ~2 min after submit.
- Spec gap: INTERFACES says preprod's repay window "scales down for terms under 14 days", but Settings has one `repay_window_ms`. Deploy uses 7 d / 3 d; needs a contract rule or a spec change (stream A / coordinator).
- Indexers return a tx's outputs even once spent, so builders cannot tell a spent position before submit; the backend should pass positions from its index.
- Cancel by a script lender is not built by the SDK (needs the lender script's withdraw-0).
