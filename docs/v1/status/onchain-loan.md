# Stream 1a: on-chain loan validator

Branch `v1/onchain-loan` (from `v1/integration` 7e9031a). Owns `on-chain/lib/yieldloan/*` (except `types.ak`) and `on-chain/validators/yieldloan.ak`.

## Done

Spec 4.1 is implemented in the loan validator `yieldloan.yieldloan.{mint,spend}`. The signature, parameters and types are unchanged from the freeze. Every row of `docs/v1/STATE_MACHINES.md` section 3 (SM-C, SM-T, SM-R, SM-D, SM-N, SM-P, SM-X, SM-G) is covered, together with the on-chain NP items (NP-01 to NP-13, NP-18, NP-19) and the on-chain EC items (EC-01, 02, 04, 05, 06, 07, 10, 11, 12, 13). Each id has at least one passing and one failing test named after it. The positive-only rows (SM-T09, SM-R08, SM-X04, SM-G05 to SM-G07) have their positive test, plus a failing one where a failure exists.

### Code map

```mermaid
flowchart LR
  V[validators/yieldloan.ak<br/>dispatch only] --> H[handlers.ak<br/>mint / spend]
  H -->|Create seed| C[create.ak]
  H -->|ByPosition| P[position.is_spent]
  H -->|Take| T[take.ak]
  H -->|Repay| R[repay.ak]
  H -->|ClaimDefault| D[claim.ak]
  H -->|GiveNotice| N[notice.ak]
  H -->|SetPayouts| S[payouts.ak]
  H -->|Close| X[close.ak]
  C & T & R & D & N & S & X --> POS[position.ak<br/>own input, one position per tx,<br/>exact mint, exact output]
  C & T & R & X --> IDS[ids.ak<br/>id, token names, stake hash, addresses]
  C & T --> SET[settings.ak<br/>Settings, price, clock, collateral, fee]
  R & D & N --> TIME[time.ak<br/>half-open ranges, windows, notice due]
  T & R & D --> PAY[payout.ak<br/>tagged payouts, NP-13]
  C & R & X --> CERT[certs.ak<br/>register, abstain, deregister]
```

The tests in `lib/yieldloan/tests/` call `handlers.mint` / `handlers.spend`, which is exactly what the validator runs. `validators/yieldloan.ak` also calls the compiled entry points once per action to measure budgets.

### What each action checks (on top of `position.spent`)

`position.spent` runs before every spend. It requires that the own input sits at a script, holds exactly one token of that policy and that token is a 29-byte state token (SM-G02), that its datum is inline (SM-G04), and that it is the only input at the loan payment credential (SM-G01).

| Action | Rules |
|---|---|
| Create (mint `Create{seed}`) | Settings authentic and not paused. The seed is spent. The mint is exactly +1 state and +1 lender, named from the seed. Exactly one output at the loan payment credential: the enterprise address, an inline `Offer{cycle: 0}`, tokens exactly state + `principal_amount`, no reference script. The terms are inside the Settings bounds and the payout addresses are payable and not the loan script. The tx registers `stake_hash(template, policy, id)` (`RegisterCredential` or `RegisterAndDelegateCredential`). |
| Take | The position is an Offer. Settings not paused. Finite range, `upper <= expires_at`, width `<= max_validity_ms`. The price record checks of spec 4.3. **`term_ms > repay_window_ms`** (added, see below). The mint is exactly +1 borrower token of the Offer's cycle. One output at `Address(Script(loan), Inline(Script(stake_hash)))` with exactly state + `collateral + reserve` and the exact `Active{opened_at: upper, due, clock: Settings}`. The open fee, if > 0, goes to the treasury, tagged, **with no withdrawal of this stake script in the tx** (added). |
| Repay | The position is Active with `due = Some(d)`. `[lower, upper) ⊆ [d - window, d + grace)` from the loan's own clock. The mint is exactly −1 borrower token of this cycle. The vote certificates for this stake script are all AlwaysAbstain, and there is at least one. The outcome is either a repost (KeepLending and `upper < until`), or `proceeds_to = Some(a)` with a tagged principal payout, Ended{Nothing} and **no withdrawal** (added), or Ended{Proceeds}. Each outcome's value is exact. |
| ClaimDefault | The position is Active with `due = Some(d)` and `lower >= d + grace`. Nothing is minted. With `proceeds_to = None`: the lender token is in an input and the result is Ended{Collateral} with the same value. With `Some(a)`: anyone may claim; there is a tagged ADA-only payout of at least the collateral, Ended{Nothing} holding the reserve, and **no withdrawal** (added). |
| GiveNotice | The position is Active, Renewable, with `due = None`. The lender token or the current borrower token is in an input. Nothing is minted. **The range is at most `term_ms` wide** (added). The output has the same address and value, and the datum is equal except `due = first opened_at + k*term >= upper + notice_ms`. |
| SetPayouts | The lender token is in an input. Nothing is minted. The output has the same address and value, and the datum is equal except `rewards_to` and `proceeds_to`, which must be payable and not the loan script. |
| Close | The position is an Offer or Ended. The lender token is in an input. The mint is exactly −1 state and −1 lender. No output at the loan payment credential. The tx deregisters this stake script. |
| ByPosition (mint) | Some input at the loan script holds a state token. That position's spend rule checks the exact mint. |

Times are normalised to half-open `[lower, upper)` before any rule, so an inclusive upper bound or an exclusive lower bound cannot widen a window by 1 ms.

### Additions beyond the spec text (please fold into spec 4.1 / STATE_MACHINES)

1. **GiveNotice range at most one term wide (SM-N03).** The due date counts from the upper bound, so the other side's notice can never be shortened. Without a bound, though, either side could set an upper bound decades ahead and move `due` there. Because NP-09 allows notice only once, the other side could then never end the loan. With the bound, a notice lands at most one period after the honest one. Tests: `sm_n03_range_one_term_wide_passes`, `sm_n03_range_wider_than_a_term_fails`, `sm_n03_far_future_upper_bound_fails`. The SDK must build GiveNotice with `upper - lower <= termMs`.
2. **No reward withdrawal of the same position beside a tagged payout (NP-13).** Reward payouts to `rewards_to` (SM-S07) carry the same position-id tag as the Repay and ClaimDefault payouts to `proceeds_to`. If `rewards_to == proceeds_to`, one output could satisfy both and a keeper (or the borrower) could skim the rewards. The loan validator therefore refuses a withdrawal from `Script(stake_hash)` in Take (fee > 0), Repay (`Some(a)`, not reposting) and ClaimDefault (`Some(a)`). The other actions, including Close (EC-10), still allow it. Tests: `np_13_*`. The SDK must not batch a withdrawal into those transactions.
3. **Take re-checks `term_ms > repay_window_ms`** (SM-G07). Settings may change between Create and Take, and the clock is copied at Take, so this keeps every loan opening before its window. It was already a rule in stage 1. Test: `sm_g07_take_term_within_the_repay_window_fails`.
4. Repay accepts the abstain vote as `DelegateVote(AlwaysAbstain)` or as `DelegateBoth{_, AlwaysAbstain}`. It fails if any vote certificate for the stake script names anything else, because certificates apply in order. Create accepts registration alone or `RegisterAndDelegateCredential`. The loan validator does not require the pool delegation; that is the stake script's concern.

### Notes for other streams

- **SDK (1c).**
  - The loan script is 12,209 bytes, under the 12,288 budget of `check-blueprint`. Always use the loan reference script, including at Create: the loan script and the stake script inline would approach the 16 KB transaction limit.
  - Output lovelace is checked exactly, and the reserve is fixed at Create. The Active output is larger than the Offer output (28 more bytes for the stake part and a longer datum), so size the reserve from the largest of the Offer, Active and Ended outputs (the "round up to a whole ADA" rule of INTERFACES 1.6 gives the margin).
  - The ranges are: Take width `<= maxValidityMs`, GiveNotice width `<= termMs`, Repay inside the window, Claim `lower >= due + grace`.
- **Shared vectors (SM-G06, `lib/yieldloan/tests/general.ak`).**
  - Position ids for the seed `000102…1f` at indexes 0, 1 and 24, the state and lender names, and the borrower names for cycles 0, 1, 23, 24, 255 and 256 were all computed outside Aiken (Python `hashlib.blake2b`, digest size 28).
  - `sm_g06_stake_hash_matches_meshjs` hashes the template cut from the freeze stub `stake.stake.publish`, following the INTERFACES 1.4 recipe (strip the outer CBOR header, prefix `03`). It equals MeshJS `resolveScriptHash(applyParamsToScript(...), "V3")` = `60a5b155…2b75`. The formula is confirmed; only the bytes change when 1b lands.
- **Stake + price (1b).** The loan validator relies on the stake script for who may publish each certificate, and on the ledger rule that deregistration needs a zero reward balance. The parameter order of `stake` must not change.
- **Wall-clock staleness.** The price age is checked against the range's lower bound, so a Take can use a price up to `max_price_age_ms + max_validity_ms` old relative to wall time. This follows the spec, and the UI's "retry in a minute" copy depends on it.

### Budgets

Each figure is the test's execution units minus the cost of building the fixture transaction in the test (`fixture_*` tests in `validators/yieldloan.ak`). It was measured with traces on, so on-chain costs are a little lower. The per-transaction limit is 14,000,000 mem and 10,000,000,000 cpu.

| Action | mem | cpu |
|---|---|---|
| Create (mint) | 441,172 | 177,637,409 |
| Take (spend) | 654,339 | 224,304,247 |
| Take, ByPosition mint | 40,850 | 31,875,659 |
| Repay → Ended{Proceeds} | 312,437 | 114,456,882 |
| Repay → payout + Ended{Nothing} | 403,345 | 147,428,616 |
| Repay → repost (KeepLending) | 307,390 | 111,448,122 |
| ClaimDefault → Ended{Collateral} | 284,593 | 97,916,128 |
| ClaimDefault → payout + Ended{Nothing} | 301,131 | 107,855,561 |
| GiveNotice | 255,255 | 92,608,444 |
| SetPayouts | 327,637 | 112,971,246 |
| Close | 202,076 | 64,487,423 |

The worst case, Take with its mint, is about 5% of the mem limit.

### Tests

There are 398 tests in this stream's files: 253 must-fail and 145 must-pass, of which 20 are property tests run with seed 42 and 200 cases each. They are spread across `lib/yieldloan/tests/{create,take,repay,claim,notice,payouts,close,mint,general,props}.ak`, plus `validators/yieldloan.ak` (dispatch, budgets, parameters) and `lib/yieldloan/time.ak`. Every failing test was checked to fail on its intended rule: the trace names the rule.

Per id, as passing / failing tests: SM-C01 1/6 · C02 3/11 · C03 7/11 · C04 1/3 · C05 2/3 · T01 1/2 · T02 2/4 · T03 1/3 · T04 5/9 · T05 3/5 · T06 1/6 · T07 3/18 · T08 2/4 · T09 1/– · R01 3/3 · R02 4/9 · R03 1/6 · R04 4/9 · R05 1/6 · R06 1/8 · R07 1/4 · R08 1/– · D01 5/8 · D02 1/10 · D03 1/7 · D04 1/2 · N01 2/7 · N02 2/3 · N03 8/18 · P01 4/3 · P02 4/16 · P03 1/2 · X01 5/1 · X02 1/7 · X03 1/4 · X04 1/– · G01 2/3 · G02 1/7 · G03 3/6 · G04 1/4 · G05 1/1 · G06 10/1 · G07 1/1 · NP-01..13, 18, 19 and EC-01, 02, 04..07, 10..13 each have at least one of both.

## Blocked

Nothing. I did not run a devnet test of the loan validator: Create must register the stake script, and the stake script is still a stub that always fails until 1b lands. `dn/flows` and `dn/neg` belong to 1c.

## Tail of `just -f on-chain/Justfile check`

```
aiken fmt --check
aiken check -D --seed 42 --max-success 200
      Summary 4600 checks, 0 errors, 0 warnings
just build
      Summary 0 errors, 0 warnings
node ../scripts/check-blueprint.mjs
yieldloan.yieldloan.spend: 12209 bytes, hash 7bb860f9a60f7119df179b6db8c34d28e839cf8c1063136b90306e0a
yieldloan.yieldloan.mint: 12209 bytes, hash 7bb860f9a60f7119df179b6db8c34d28e839cf8c1063136b90306e0a
stake.stake.publish: 205 bytes, hash ad084a5b21c5edfd4aed82bd28fc266cc08b3b46b1c82fc402d20037
price.price.mint: 292 bytes, hash ed9a974b65deb4708f391dbbe91ddc739a3d3834279a58515a052a4a
settings.settings.mint: 3670 bytes, hash 451554ef8b5146915c5b5494dcf8e038fc568e7cf357bab4d372c123
admin.admin.withdraw: 127 bytes, hash 5b35a41b82a04e04c7f08c8afba6a1dd57d2c37804aa9a2b856a639d
EXIT 0
```

Off-chain (`just -f off-chain/Justfile check`) still reports the same 18 stage-1 builder failures as at the freeze ("Tests 18 failed | 136 passed (154)"); 1c owns those. The root `just check` is therefore still red on off-chain.

## Interface requests

No shape changes. These are wording requests for `spec/v1.md` 4.1 and `docs/v1/STATE_MACHINES.md`, to be applied by integration:

1. SM-N03: add "the validity range is at most `term_ms` wide" (must fail: a range one ms wider; an upper bound far in the future).
2. NP-13 / SM-R05 / SM-D03 / SM-T08: add "no reward withdrawal of the position's stake script in a transaction that checks a tagged payout of the loan validator" (must fail: Claim or Repay to `proceeds_to` plus a withdrawal). Mirror it in INTERFACES 1.6 ("Other required parts") for Take, Repay and ClaimDefault.
3. SM-T07 or SM-G07: add "Take requires `term_ms > repay_window_ms` of the clock it copies".

- **Fix round (12 Dec, integration):** SEC-01 / SM-P04 (`lib/yieldloan/payouts.ak`: SetPayouts on a dated Active needs a finite upper bound `<= due - repay_window_ms`) changes the loan validator: `yieldloan.yieldloan.spend` / `.mint` are now 12278 bytes (10 under the 12 KiB gate of `scripts/check-blueprint.mjs`; the SetPayouts traces were shortened to fit), hash `943ccbb0b142f226fde4f037844b2468df7c64e6bf6e895b4e885f48` (the check output above is from before it). The auditor's `lib/yieldloan/tests/security.ak` is committed; the Settings inline tests are named `sm_st01_*` (F7).
