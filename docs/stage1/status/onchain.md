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

- Repay and cancel also run the mint handler (`BurnPosition`), so add the burn row to them.
- `just check`: `Summary 2724 checks, 0 errors, 0 warnings` · `7043 bytes`.
