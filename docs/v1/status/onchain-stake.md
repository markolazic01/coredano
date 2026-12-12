# Stream 1b: on-chain stake + price (`v1/onchain-stake`)

Spec sections 4.2 (stake script), 4.3 (price record, admin) and 4.4 (Settings admissibility), checklist rows SM-S01 to SM-S10, SM-PR01 to SM-PR03, SM-ST02 and SM-ST03, plus the NP and EC rows they cover.

## Done

| Commit | What |
|---|---|
| `feat(on-chain): per-position stake script (spec 4.2)` | `validators/stake.ak`, `lib/stake/{script,position,names,template}.ak`, tests in `lib/stake/tests/{register,delegate,withdraw,deregister}.ak` |
| `feat(on-chain): price record, Take price check and M-of-N admin (spec 4.3)` | `validators/{price,admin}.ak`, `lib/price/{record,check,admin}.ak`, tests in `lib/price/tests/{price,check,admin}.ak` |
| `feat(on-chain): admissible ranges for the v1 Settings fields (spec 4.4)` | `validators/settings.ak` (assigned to 1b by INTERFACES section 0) |
| `build(on-chain): regenerate the blueprint` | `blueprint/plutus.json`, `on-chain/plutus.json` (generated; on a merge conflict, rebuild) |

### Stake script (spec 4.2)

The validator only forwards to `lib/stake/script.ak` (`publish`, `withdraw`), so the tests run the code the validator runs. The redeemer names the handler: `publish` needs `Certify`, `withdraw` needs `Withdraw`.

| Certificate or action | Passes when | Rule |
|---|---|---|
| `RegisterCredential` | the lender token `01 ++ id` is minted (+1) in the tx | SM-S01 |
| `RegisterAndDelegateCredential` to a pool | same as register | SM-S01 |
| `RegisterAndDelegateCredential` with a vote | never | SM-S10 |
| pool delegation | the lender token is in a spent input or minted | SM-S02 |
| vote delegation | (a) the position is `Active` in the tx's outputs (Take, GiveNotice, SetPayouts) or else its reference inputs (later), and the borrower token of that cycle is present; or (b) the DRep is `AlwaysAbstain`, the tx spends the `Active` position and burns (−1) its cycle's borrower token (Repay) | SM-S03, SM-S04 |
| `DelegateBoth` | the pool rule and the vote rule | SM-S05 |
| `UnregisterCredential` | the lender token present and the state token `00 ++ id` burned (−1) | SM-S09 |
| anything else (pool, DRep, committee) | never | SM-S10 |
| withdrawal of `amount` | the position is a **reference input, or spent with its state token burned (Close)**; if `amount > 0`: the tagged outputs (inline datum = this stake script's hash) at Settings `treasury_address` together hold ≥ `ceil(amount × treasury_share_bps / 10000)` lovelace; then `rewards_to = None`: the lender token present; `Some(a)`: the outputs to `a` tagged with the position id hold ≥ `amount − that minimum`. A 0 withdrawal reads no Settings and owes nothing. | SM-S06, SM-S07, SM-S08 |

"Present" means a spent input holds the token, or the tx mints it (+1). A reference input never counts. The position is the UTxO that holds `00 ++ id` and whose payment credential is `Script(loan_policy)`.

**Why a withdrawal may not ride along with Repay or ClaimDefault (NP-13).** With `rewards_to = proceeds_to = Some(a)`, ClaimDefault pays `a` the collateral, tagged with the position id. In the same tx that output would also satisfy the `rewards_to` share, and the keeper would pocket the rewards. Spec 4.2 already says "reference input, or spent in the same tx (Close)", and the script enforces exactly that. Tests: `np_13_a_withdrawal_next_to_a_claim_fails`, `np_13_a_withdrawal_next_to_a_repay_fails`.

**Size.** The script travels inline in every tx that runs it (each position has its own hash, so it cannot be a shared reference script). Datums are authentic (the state token sits only at the loan script; Settings is found by its NFT), so the script reads them by field instead of decoding them in full: 2843 bytes, down from 3909. Two tests pin the field indexes to the frozen types: `settings_and_terms_field_indexes_match_the_types` (Settings 10 = `treasury_address`, 19 = `treasury_share_bps`) and `rewards_to_reads_field_6_of_the_terms`.

**A bug caught by the failing tests, and how to avoid it.** The first version bound the treasury check with `let x = if ... { expect paid; share }` and used `x` only in the `Some(a)` branch. Aiken moves a `let` into the branches that use it, so the `None` branch (the lender withdrawing) never checked the treasury share. Eight `fail` tests caught it. Every check is now an explicit conjunct. 1a: watch for the same pattern.

### Helpers for the loan validator (1a)

| Function | Module | Use |
|---|---|---|
| `stake_hash(template, loan_policy, position_id) -> ScriptHash` | `stake/template` | Computes `blake2b_224(prefix ++ loan_policy ++ middle ++ position_id ++ suffix)`, for Create (register), Take (base address), Repay (abstain cert) and Close (deregister). |
| `state_name(id)`, `lender_name(id)`, `borrower_name(id, cycle)` | `stake/names` | Token names. The vectors were computed outside Aiken (Python blake2b), for SM-G06. |
| `fresh_price(reference_inputs, lower, settings) -> PriceRecord` | `price/check` | **The price check of Take.** It finds the reference input holding Settings `price_nft`, which must carry only the NFT and ADA (NP-18), reads the `current` `PriceRecord` (a pending `next` is ignored), and fails unless `num > 0`, `den > 0`, `as_of <= lower`, `lower - as_of <= max_price_age_ms` and `min_price <= num/den <= max_price` (cross-multiplied). It returns the record for the collateral formula. `lower` is the tx's finite lower bound; the loan computes it, and SM-T02 (range width, `upper <= expires_at`) stays with the loan. |
| `is_usable(record, lower, settings) -> Bool` | `price/check` | The same checks as a pure predicate. |
| `read(reference_inputs, price_nft) -> PriceRecord` | `price/check` | Read only, no checks. |

Example (Take):

```aiken
use price/check
use stake/template.{stake_hash}

expect Finite(lower) = self.validity_range.lower_bound.bound_type
let price = check.fresh_price(self.reference_inputs, lower, settings)
let staked_to = stake_hash(stake_template, loan_policy, position_id)
```

What the stake script assumes from the loan validator (1a):
1. The state token is minted once at Create and only ever sits at `Script(loan_policy)`, with an inline, well-formed `PositionDatum` (SM-C02, SM-T07, SM-G04). The stake script reads `cycle` and `terms.rewards_to` by field.
2. The lender token is minted only at Create. A borrower token is minted only at Take (for the Active output's cycle) and burned only at Repay.
3. Repay carries the `AlwaysAbstain` cert (SM-R07). The stake script accepts it because the Active is spent and its borrower token burned.

### Price record and admin (spec 4.3)

- `validators/price.ak` → `lib/price/record.ak`: the library's `reference_mint` / `reference_spend`. The value predicate is `is_price_record`: a `PriceRecord` with `num > 0`, `den > 0`, `as_of >= 0`, and any other shape fails (SM-PR01). The admin proposes and applies; apply needs `lower >= next_apply` (SM-PR02). Close and burn are the library's: the admin may close the record, which stops every Take.
- `validators/admin.ak` → `lib/price/admin.ak`: `withdraw` passes when `members_signed(members, threshold, extra_signatories)`. A member counts once, non-members are ignored, and the threshold must be in `1..=distinct members`. `publish` accepts only `RegisterCredential` (`withdraw_zero.accept_registration`), so the admin can never be deregistered (SM-PR03).

### Settings (spec 4.4)

`is_protocol_settings` adds the v1 ranges of INTERFACES 1.2: `10000 <= min_ratio_bps <= max_ratio_bps`; `price_nft` has a 28-byte policy and a name of at most 32 bytes; `max_price_age_ms > 0`; both price bounds are positive and `min_price <= max_price`; `notice_ms >= 0`; `0 <= treasury_share_bps <= 10000`. Each bound is tested at its edge and one past it (SM-ST02). The devnet and preview/preprod values pass (SM-ST03).

## Tests

All tests are on-chain (`aiken check`). The test name carries the checklist id.

| File | Tests | Ids |
|---|---|---|
| `lib/stake/tests/register.ak` | 18 | SM-S01 (2 pass, 5 fail), SM-S10 (9 fail), redeemer split (2 fail) |
| `lib/stake/tests/delegate.ak` | 36 | SM-S02, SM-S03, SM-S04, SM-S05, NP-14, NP-15, EC-11, EC-13 |
| `lib/stake/tests/withdraw.ak` | 39 | SM-S06, SM-S07, SM-S08 (+1 property, 200 cases), NP-13, NP-15, NP-17, EC-08, EC-09, EC-10, EC-11, EC-13 |
| `lib/stake/tests/deregister.ak` | 8 | SM-S09, NP-15, NP-16 |
| `lib/stake/{names,template,script,position}.ak` | 12 | SM-G06 vectors, template vector, treasury rounding, field indexes |
| `lib/price/tests/price.ak` | 21 | SM-PR01, SM-PR02 |
| `lib/price/tests/check.ak` | 18 | SM-T04, EC-01, EC-02, NP-18 |
| `lib/price/tests/admin.ak` | 12 | SM-PR03 |
| `validators/settings.ak` (added) | 10 | SM-ST02, SM-ST03 |

174 tests added. `aiken check` reports 599 checks (226 at the freeze). Every rule has at least one passing and one failing test. Each failing test changes one thing in a fixture that passes; control tests (`sm_s02_control_...`, `sm_s10` uses the same fixture) show the fixture itself is valid.

### Template recipe checked on the real script (INTERFACES 1.4)

I ran a scratch script (not committed: `scripts/` belongs to 1f, `off-chain/` to 1c) on the real `stake.stake.publish` with MeshJS 2.0.1. Sentinels `ab×28` and `cd×28` each occur exactly once. The cut sizes are **prefix 2897, middle 6, suffix 2** bytes. On 50 of 50 random `(loan_policy, position_id)` pairs, the template hash equals `resolveScriptHash(applyParamsToScript(...), "V3")`. The loan validator's applied `stake_template` therefore adds about 2.9 KB to the loan script. The loan script is used as a reference script, so the size is fine, but it is one more reason to keep the stake script small.

### Devnet smoke test (the node judges)

I ran the real stake script against the running devnet through its APIs only, with new wallets. No devnet restart, no port bound. Positives used local evaluation; negatives were sent with `evaluator: null` and a fixed budget, so the node itself refused them (the vote trial's method). The loan validator is still a stub, so a native-script policy stood in for `loan_policy`: it minted the state, lender and borrower tokens, and its script address held the position UTxO with real `PositionDatum`s. The Settings NFT held the devnet `ProtocolSettings`.

| # | Step | Expected | Result | Budget (mem / steps) |
|---|---|---|---|---|
| 1 | setup: mint a Settings NFT holding the devnet ProtocolSettings | pass | passed (as expected) | — |
| 2 | SM-S01 neg: register without the lender token minted (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 3 | SM-S01/SM-S02 Create: mint state + lender, register + delegate pool | pass | passed (as expected) | 75437 / 21018968, 81237 / 22926372 |
| 4 | NP-14 neg: the lender delegates the vote (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 5 | SM-S03 Take: Active output + borrower token minted + vote delegation | pass | passed (as expected) | 179291 / 55375953 |
| 6 | NP-14/SM-S04 neg: the lender resets the vote without a Repay (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 7 | NP-15 neg: the borrower changes the pool (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 8 | SM-S03 vote change: borrower token in input, Active as reference input | pass | passed (as expected) | 202197 / 64691224 |
| 9 | SM-S02 pool change: lender token in input | pass | passed (as expected) | 80893 / 22622884 |
| 10 | SM-S06/EC-09 lender withdraws the balance (0), position as reference input | pass | passed (as expected) | 152941 / 48150162 |
| 11 | NP-16/SM-S09 neg: deregister while the position exists (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 12 | NP-17/SM-S08 neg: withdraw 35076498 with an untagged treasury output (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 13 | NP-15/SM-S06 neg: a keeper withdraws 35076498 with rewards_to = None (node) | refused | refused by the node (`ValidationTagMismatch`, script error) (as expected) | — |
| 14 | SM-S06/EC-09 lender withdraws the balance (35076498), position as reference input | pass | passed (as expected) | 356900 / 120319923 |
| 15 | SM-S04 Repay: borrower token burned, vote -> AlwaysAbstain | pass | passed (as expected) | 245348 / 79615014 |
| 16 | SM-S09/EC-10 Close: burn state + lender, withdraw 0 with share, deregister | pass | passed (as expected) | 139970 / 39914670 |

All 16 steps behaved as expected. Script hash `cbbde28f…2984`, applied size 2963 bytes. The 35,076,498-lovelace withdrawal is the position's own rewards, which started about 4 epochs after the collateral landed. It paid the treasury 3,507,650 lovelace tagged with the stake hash, so it exercised the field-wise Settings read on the node. The Close found a balance of 0 (the withdrawal just before had emptied it), so it only deregistered; a Close that withdraws a positive balance is covered by the unit tests (EC-10). Fees were 0.32 to 0.34 ADA per transaction. Wallets are new, and their mnemonics stay in a scratch file outside the repo.

## Known limits and notes

1. **Legacy registration griefing.** The pre-Conway `StakeRegistration` certificate needs no witness, so anyone could register a position's stake credential before its Create lands. Create's own registration would then fail with "already registered", and the lender retries with a new seed, so a new position id. The attacker's 2 ADA deposit is stuck forever, because deregistration needs the state token burned. Griefing only; the SDK can map the node error to "retry". The ledger plans to remove the legacy certificate.
2. **`Ended { Collateral }` keeps the defaulted borrower's DRep** until Close (spec section 12, item 8). The stake script cannot change that: after a default nobody holds a current borrower token.
3. Withdrawals cannot ride along with Take, Repay, ClaimDefault, GiveNotice or SetPayouts (see NP-13 above). Close may withdraw.
4. The admin can close the price record (library `Close`), which stops every Take until a new record and a Settings change to its `price_nft`. Spec 4.3 does not forbid it. Say if it should be refused.

## Interface requests

1. **INTERFACES 1.6, Close row:** add Settings to the reference inputs whenever the stake balance is greater than 0. The withdrawal at Close reads `treasury_address` and `treasury_share_bps`. The Withdraw row already lists Settings.
2. **INTERFACES 1.6, Withdraw row (wording):** "an output at Settings `treasury_address` with ≥ ..." should read "outputs at Settings `treasury_address` tagged with `stake_hash`, together ≥ ...", and the same for the payee ("outputs to `a` tagged with `position_id`, together ≥ ..."). The script sums the tagged outputs. Tags keep this safe; a single output still passes.
3. **INTERFACES 1.6, a note for 1c:** a withdrawal may share a tx only with a Close of its position, or reference the position. It is refused next to Take, Repay, ClaimDefault, GiveNotice or SetPayouts (NP-13). Withdrawals of several positions may share a tx (keeper batch), each with its own tags.
4. **STATE_MACHINES SM-S01:** the stake script checks "lender token minted (+1)", which matches the row. Listed only so 1c's `sdk/stake` model uses the same rule: re-registration by a holder who did not mint is refused.

## Tail of `just check` (on-chain, from this worktree)

```
      Summary 599 checks, 0 errors, 0 warnings
just build
   Generating project's blueprint (./plutus.json)
      Summary 0 errors, 0 warnings
node ../scripts/check-blueprint.mjs
yieldloan.yieldloan.spend: 387 bytes, hash 209ea9470c8ee34594f166b611f63a94b67302dcfc1fa67dcbd0d4b7
yieldloan.yieldloan.mint: 387 bytes, hash 209ea9470c8ee34594f166b611f63a94b67302dcfc1fa67dcbd0d4b7
stake.stake.publish: 2843 bytes, hash 11b366bf1775d70044abce4d4a0cbafc98873ab81ef8e29b663b8351
stake.stake.withdraw: 2843 bytes, hash 11b366bf1775d70044abce4d4a0cbafc98873ab81ef8e29b663b8351
price.price.spend: 2611 bytes, hash cdca20b233109e049d69d69c5dd8ec6846b35e7f5ac012f0d5098755
price.price.mint: 2611 bytes, hash cdca20b233109e049d69d69c5dd8ec6846b35e7f5ac012f0d5098755
settings.settings.spend: 4219 bytes, hash 5063f5e52cfe07253abb4e7a2ce32cc1dc894a492f4e9a4392951bd1
settings.settings.mint: 4219 bytes, hash 5063f5e52cfe07253abb4e7a2ce32cc1dc894a492f4e9a4392951bd1
admin.admin.withdraw: 414 bytes, hash 5f00e66e4c3ccb3fd0962f9c4f8f78efb9bd1d53f2fc1c8d486f4bf7
admin.admin.publish: 414 bytes, hash 5f00e66e4c3ccb3fd0962f9c4f8f78efb9bd1d53f2fc1c8d486f4bf7
EXIT 0
```

Root: the on-chain part is green and gitleaks reports "no leaks found". `off-chain` still has the same 18 stage-1 builder failures as at the freeze (`vitest run`: 18 failed, 136 passed), which belong to 1c. The semgrep finding in `demo/e2e/helpers.ts` belongs to 1f. I did not run the root `just check` end to end, because its backend, frontend and demo steps belong to other streams, and those streams also own the port rules for them.
