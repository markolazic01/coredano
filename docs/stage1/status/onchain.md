# Status: onchain

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## A1 done, A2 done
- Mint `MintPosition` (`offer.create`) and `BurnPosition` (`position.only_burns`); create-offer rules. Tests: `lib/yieldloan/tests/create.ak`.
- `just check` (on-chain): `Summary 2724 checks, 0 errors, 0 warnings` · blueprint `yieldloan.yieldloan.{spend,mint}: 7043 bytes`.
- Interface note (for B4 deploy): the Settings UTxO's inline datum is the ContractsLibrary `SettingsDatum`, with `current` = the `ProtocolSettings` constructor itself (not wrapped). The `settings_typed` validator wants `Constr(0, [_])`, which a 12-field `ProtocolSettings` is not, so deploy with a validator whose `validate_datum` accepts it.
- Spec clarifications (in `spec/yieldloan.md`): the offer output has no reference script and its lovelace is the reserve; `lender_address` must be payable and not the script; `lender_stake` is 28 bytes.

## A3 done
- Cancel: lender authorises (key signature, or a withdrawal of the script credential), only script input, exactly its NFT burned. Tests: `tests/cancel.ak`.
- `just check`: `Summary 2724 checks, 0 errors, 0 warnings`.

## A4 done
- Accept: full loan address pinned with `Inline(lender_stake)`, exact value, Active datum equality, times from the upper bound, fee (0 allowed) to the treasury, no minting. Tests: `tests/accept.ak`, including stake hijack (attacker key, none, key hash as script).
- Flag: the ticket says "the principal goes to the borrower", the spec says the validator does not check it. I followed the spec (the borrower builds the transaction; `accept_offer_ignores_where_the_principal_goes`). Coordinator: confirm or change the spec.
- `just check`: `Summary 2724 checks, 0 errors, 0 warnings`.

## A5 done
- Repay: window `[repay_from, default_from)`, only script input, NFT burned, tagged lender payout (`repay_amount` + reserve), untagged borrower payout. Tests: `tests/repay.ak`, including double satisfaction (two loans in one transaction, with and without a second payout).
- `just check`: `Summary 2724 checks, 0 errors, 0 warnings`.

## A6 done
- Claim default: from `default_from`, only script input, NFT burned, tagged lender payout of collateral + reserve. Tests: `tests/claim.ak`.
- `just check`: `Summary 2724 checks, 0 errors, 0 warnings`.

## A7 done
- Property tests for invariants 1 to 7 and the fee formula (`tests/properties.ak`, seed 42, 200 runs); gift-card example removed (validator, helpers, `spec/giftcard.md`, README mention).
- Execution units, through the validator entry points (`validators/yieldloan.ak` dispatch tests, traces silent; fixture construction included, so these are upper bounds). Limit per tx: 14,000,000 mem, 10,000,000,000 cpu.

| Action | mem | cpu | share of limit (mem / cpu) |
|---|---|---|---|
| create (mint) | 440,188 | 159,951,616 | 3.1% / 1.6% |
| cancel | 249,637 | 77,472,849 | 1.8% / 0.8% |
| accept | 822,083 | 279,186,799 | 5.9% / 2.8% |
| repay | 544,303 | 178,422,061 | 3.9% / 1.8% |
| claim default | 449,860 | 146,401,211 | 3.2% / 1.5% |
| burn (mint) | 156,447 | 58,525,191 | 1.1% / 0.6% |

- Cancel, repay and claim default also run the mint handler (`BurnPosition`): add the burn row to each.
- `just check`: `Summary 2724 checks, 0 errors, 0 warnings` · `7043 bytes`.

## A8 done
Self-review against the 33-item review-contract checklist. No open critical or high findings. The items that apply:
- 1 double satisfaction and 8 invariant: at most one script input per transaction, and every lender payout carries the position-name tag.
- 5 staking: the loan output's full address is pinned. Lender and borrower payouts compare full addresses.
- 10 and 29 minting: create mints exactly `{name: 1}`. Each spend requires `{name: -1}`, and accept requires nothing minted under the policy. Burning alone needs the NFT, which only ever sits at the script.
- 14 and 19 authentication: Settings is found by its NFT among reference inputs. A position is found by exactly one policy token.
- 15 time: an accept range is finite and at most `max_validity_ms` wide. The borrower can therefore push `opened_at` later by up to that much, which is bounded and accepted.
- 22 dust: offer and loan values are exact.
- 23 unpayable addresses: `lender_address` is checked at create and `borrower_address` at accept.

Documented, not fixed:
- A script lender is authorised for cancel by the mere presence of its withdrawal (the ContractsLibrary caution). Its withdraw handler must check the transaction itself.
- A `lender_stake` of the YieldLoan script hash would lock that loan's rewards. Only the lender loses, and the spec allows any credential.
- Interface note for B and C: value sent to the script without a position NFT can never be spent, so `decodePosition` must require exactly one policy token.
- Root `just check` blocker, outside my directories: the root Justfile line `existing=$(for d in ...; do [ -d "$d/src" ] && echo "$d"; done)` exits 1 under `set -e` when the last directory has no `src`, so root check fails right after gitleaks ("no leaks found"). Fix: append `|| true`, or use `if`.
- `just check` (on-chain): `Summary 2724 checks, 0 errors, 0 warnings` · `7043 bytes`.

## LC-06 (states-chain): done
- Accept requires `opened_at < repay_from < default_from` (`time.is_ordered`), so no Active loan is born in its repay window, with an empty window, or already claimable. Tests: unit pass/fail per case in `tests/accept.ak`; properties `prop_accept_of_an_unordered_loan_window_fails` and `prop_every_accepted_loan_can_be_repaid_and_then_claimed` (Settings fuzzed past their valid ranges; every Active state reachable through accept has an exit).
- Settings validator (`off-chain/settings/validators/settings.ak`) now decodes `ProtocolSettings` and range-checks it: `min_principal > 0`, `0 < repay_window_ms < min_duration_ms <= max_duration_ms`, `grace_ms >= 0`, fees `>= 0`, `max_validity_ms > 0`; with unit tests and `prop_admitted_settings_order_every_loan`.
- `just check` (on-chain): 3764 checks, 0 errors, 0 warnings; script 7140 bytes, hash 966a61c3…; accept_offer_succeeds mem 910,282 / cpu 301,889,082 (about 7% / 3% of the per-transaction limit).
- Both script hashes change: preprod needs a redeploy (`deployments/preprod.json` is stale until then). The running devnet keeps its own deployment until its next `just demo fresh`.
- LC-07: already fixed before this branch (preprod minimum term 14 days, no scaling promise in INTERFACES); the Settings range check now enforces `repay_window_ms < min_duration_ms` on chain.
