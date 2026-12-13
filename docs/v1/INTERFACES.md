# YieldLoan v1 interfaces

The contract between the v1 streams (spec/v1.md section 11). The product rules are in `spec/v1.md`; the test checklist is `docs/v1/STATE_MACHINES.md`. This file says **how the pieces talk**: on-chain data shapes and transaction shapes, the deployment file, the SDK's public API, the REST API, time and network values, environment and ports.

Build against this file, never against another stream's source. If you need a shape changed, write it under "Interface requests" in `docs/v1/status/<your stream>.md` and keep coding against the frozen shape with a stub. The integration step applies accepted requests here.

Contents: [0 Streams](#0-streams-and-ownership) · [1 On-chain](#1-on-chain) · [2 Deployment file](#2-deployment-file) · [3 SDK](#3-sdk-coredano-off-chain) · [4 REST API](#4-rest-api-backend) · [5 Frontend contracts](#5-frontend-contracts) · [6 Networks and time](#6-networks-and-time) · [7 Environment](#7-environment) · [8 Ports](#8-ports-and-processes)

## 0. Streams and ownership

| Stream | Branch | Owns | Status file |
|---|---|---|---|
| 1a On-chain: loan | `v1/onchain-loan` | `on-chain/lib/yieldloan/*` except `types.ak`, `on-chain/validators/yieldloan.ak` | `docs/v1/status/onchain-loan.md` |
| 1b On-chain: stake + price | `v1/onchain-stake` | `on-chain/validators/{stake,price,admin,settings}.ak`, `on-chain/lib/stake/`, `on-chain/lib/price/` | `docs/v1/status/onchain-stake.md` |
| 1c SDK | `v1/sdk` | `off-chain/` | `docs/v1/status/sdk.md` |
| 1d Backend | `v1/backend` | `backend/` | `docs/v1/status/backend.md` |
| 1e Frontend | `v1/frontend` | `frontend/` | `docs/v1/status/frontend.md` |
| 1f Demo, docs, deploy | `v1/demo` | `demo/`, `README.md`, `DEMO.md`, `deployments/`, `scripts/`, `docs/v1/backtest/` | `docs/v1/status/demo.md` |
| 0 Freeze / integration | `v1/integration` | `spec/`, `docs/v1/` (except `backtest/` after the freeze), `on-chain/lib/yieldloan/types.ak` | this file |

`on-chain/validators/settings.ak` is assigned to 1b: it must add the admissible ranges of the v1 Settings fields (section 1.2, "Settings admissibility"). The freeze only added the new fields to its test sample.

State at the freeze (commit on `v1/integration`): `types.ak` holds the v1 types; `validators/{yieldloan,stake,price,admin}.ak` are **stubs** with the frozen signatures whose handlers always fail, so `blueprint/plutus.json` already has every v1 title and parameter. The stage 1 rule modules (`lib/yieldloan/{offer,loan,time,settings}.ak` and `lib/yieldloan/tests/`) were removed because they cannot compile against the v1 types; `guard.ak`, `payout.ak` and `position.ak` still compile and may be reused or deleted by 1a. Stage 1 code is on `master` (`git show master:on-chain/lib/yieldloan/offer.ak`).

## 1. On-chain

### 1.1 Validators (blueprint `blueprint/plutus.json`)

| Blueprint titles | File | Parameters, in this order | Purpose |
|---|---|---|---|
| `yieldloan.yieldloan.mint`, `.spend` | `validators/yieldloan.ak` | `settings_policy: PolicyId`, `settings_token_name: AssetName`, `stake_template: StakeTemplate` | Position UTxOs and the state / lender / borrower tokens (one script, so policy id = script hash = "loan policy"). |
| `stake.stake.publish`, `.withdraw` | `validators/stake.ak` | `settings_policy: PolicyId`, `settings_token_name: AssetName`, `loan_policy: PolicyId`, `position_id: ByteArray` | One instance per position: the stake credential of its collateral (spec 4.2). |
| `price.price.mint`, `.spend` | `validators/price.ak` | `seed: OutputReference`, `admin: Credential`, `token_name: AssetName`, `apply_delay_ms: Int` | The price record: ContractsLibrary Settings whose `current` is a `PriceRecord` (spec 4.3). |
| `settings.settings.mint`, `.spend` | `validators/settings.ak` | `seed: OutputReference`, `admin: Credential`, `token_name: AssetName`, `apply_delay_ms: Int` | Protocol Settings, `current` is a `ProtocolSettings` (unchanged signature). |
| `admin.admin.withdraw`, `.publish` | `validators/admin.ak` | `members: List<VerificationKeyHash>`, `threshold: Int` | M-of-N admin behind a zero-withdrawal credential (`members_signed`); `publish` accepts only its registration. The `admin` of Settings and price is `Script(admin hash)`. |

`scripts/check-blueprint.mjs` (run by `just -f on-chain/Justfile check`) fails if a title is missing or a parameter list differs from this table. Every validator takes parameters as Plutus Data, applied in the order above (MeshJS `applyParamsToScript(code, params, "JSON")`).

Deploy order (no cycles): admin → principal token (test networks) → price record (admin) → Settings (admin, `price_nft`) → stake template (Settings NFT) → loan validator (Settings NFT, stake template) → loan reference script.

### 1.2 Data shapes (source: `on-chain/lib/yieldloan/types.ak`)

Constructor indexes and field order are frozen. `Option`: `Some` = 0, `None` = 1. `Bool`: `False` = 0, `True` = 1. `Address`, `Credential`, `OutputReference` are the stdlib shapes (`Credential`: `VerificationKey` 0, `Script` 1).

```aiken
Asset          = Constr 0 [policy_id: B28, asset_name: B]
EndOfTerm      = PayBack 0 [] | KeepLending 1 [until: Int] | Renewable 2 []
LoanTerms      = Constr 0 [principal_asset: Asset, principal_amount: Int, ratio_bps: Int,
                           min_collateral_lovelace: Int, term_ms: Int, end: EndOfTerm,
                           rewards_to: Option<Address>, proceeds_to: Option<Address>]
LoanClock      = Constr 0 [repay_window_ms: Int, grace_ms: Int, notice_ms: Int]
Holding        = Nothing 0 [] | Proceeds 1 [] | Collateral 2 []
PositionDatum  = Offer  0 [terms: LoanTerms, cycle: Int, expires_at: Int]
               | Active 1 [terms: LoanTerms, cycle: Int, collateral_lovelace: Int, opened_at: Int,
                           due: Option<Int>, clock: LoanClock]
               | Ended  2 [terms: LoanTerms, cycle: Int, holds: Holding]
SpendAction    = Take 0 | Repay 1 | ClaimDefault 2 | GiveNotice 3 | SetPayouts 4 | Close 5   (no fields)
MintAction     = Create 0 [seed: OutputReference] | ByPosition 1 []
Fraction       = Constr 0 [num: Int, den: Int]
ProtocolSettings = Constr 0 [
  version, principal_asset: Asset, min_principal, min_duration_ms, max_duration_ms,
  fee_fixed_ppm, fee_per_year_ppm, repay_window_ms, grace_ms, max_validity_ms,
  treasury_address: Address, paused: Bool,                               -- stage 1 fields, unchanged
  min_ratio_bps, max_ratio_bps, price_nft: Asset, max_price_age_ms,
  min_price: Fraction, max_price: Fraction, notice_ms, treasury_share_bps ]  -- v1 additions
PriceRecord    = Constr 0 [num: Int, den: Int, as_of: Int]
StakeAction    = Certify 0 [] | Withdraw 1 []
StakeTemplate  = Constr 0 [prefix: B, middle: B, suffix: B]
SettingsDatum  = Constr 0 [current: Data, next: Option<Data>, next_apply: Option<Int>]   -- ContractsLibrary, unchanged
```

Settings and the price record are both a ContractsLibrary `SettingsDatum` whose `current` is the bare `ProtocolSettings` / `PriceRecord` constructor (not wrapped). Clients find each by its NFT, never by a stored UTxO reference (propose and apply move it).

**One deviation from the spec text, by design:** `Active` carries `clock: LoanClock`, the repay window, grace and notice lengths copied from Settings at Take. Spec 4.1 names these as Settings values; copying them keeps the stage 1 invariant that the Settings admin cannot move the dates of a running loan, and means Repay, ClaimDefault and GiveNotice never read Settings.

**Settings admissibility (stream 1b, `validators/settings.ak`).** Existing ranges stay. New: `10_000 <= min_ratio_bps <= max_ratio_bps`; `price_nft` has a 28-byte policy id and a name of at most 32 bytes; `max_price_age_ms > 0`; `min_price.num > 0`, `min_price.den > 0`, same for `max_price`, and `min_price <= max_price` (cross-multiplied); `notice_ms >= 60_000`; `0 <= treasury_share_bps <= 2_000` (external review 2; accepted at integration). The Settings spend handler refuses the library's `Close` and the mint handler its `Burn`. The price record admits a `PriceRecord` with `num > 0`, `den > 0`, `as_of >= 0`.

### 1.3 Identifiers, token names, tags

| Thing | Definition | Size |
|---|---|---|
| `position_id` | `blake2b_224(cbor.serialise(seed))`, `seed` = the `OutputReference` spent by Create | 28 bytes |
| State token | `#"00" ++ position_id` under the loan policy | 29 bytes |
| Lender token | `#"01" ++ position_id` | 29 bytes |
| Borrower token of cycle `c` | `#"02" ++ blake2b_224(position_id ++ cbor.serialise(c))` | 29 bytes |
| Payout tag | inline datum `B position_id` on every output paid to `rewards_to` / `proceeds_to` and on the open-fee output | |
| Treasury tag | inline datum `B stake_script_hash` on every treasury share of a reward withdrawal | |

`cbor.serialise(seed)` is the Plutus Data CBOR of `Constr 0 [B tx_hash, I output_index]` (stdlib v4 `OutputReference`). `cbor.serialise(c)` is the CBOR of the integer as Data. The SDK must reproduce both byte for byte (test vectors in the SDK's codec tests, checked against `aiken check` output by 1a).

"Token X is present" = a spent input holds it, or the transaction mints it (+1). The loan validator requires that a transaction spends at most one input at the loan payment credential.

### 1.4 Stake script hash on-chain (the template)

The loan validator must check that the collateral is staked to *this position's* stake script, so it computes that script's hash from a template instead of trusting a datum:

```
stake_hash(loan_policy, position_id) = blake2b_224(prefix ++ loan_policy ++ middle ++ position_id ++ suffix)
```

The SDK derives `StakeTemplate { prefix, middle, suffix }` at deploy time:

1. `code` = blueprint `stake.stake.publish` compiledCode.
2. `applied = applyParamsToScript(code, [B settings_policy, B settings_token_name, B SA, B SB], "JSON")` with sentinels `SA = 0xab × 28`, `SB = 0xcd × 28`.
3. Strip MeshJS's outer CBOR bytestring header from `applied` (it is double-wrapped); the result is the singly-wrapped script whose hash is `blake2b_224(#"03" ++ bytes)`.
4. Assert `SA` and `SB` each occur exactly once, `SA` first. `prefix = #"03" ++ bytes[..SA]`, `middle = bytes[SA+28..SB]`, `suffix = bytes[SB+28..]`.
5. Self-check: for random `loan_policy`, `position_id`, the template hash equals `resolveScriptHash(applyParamsToScript(...real values...), "V3")`.

Proven during the freeze on the stub blueprint: 50 of 50 random pairs match (prefix 261 bytes, middle 6, suffix 2 for the stub; sizes grow with the real script). The order of the stake parameters must not change; the Settings NFT parameters are constant per deployment and end up inside `prefix`.

Each position's stake script is a distinct script, so it cannot be a shared reference script: every transaction that runs it (Create, vote delegation at Take, withdrawals, pool and vote changes, Repay's abstain, Close) carries it inline (`certificateScript(cbor, "V3")` / `withdrawalScript(cbor, "V3")`).

### 1.5 Where the position UTxO lives

| State | Address | Value, exactly |
|---|---|---|
| Offer | `Address(Script(loan_policy), None)` (the enterprise loan address) | state token + `principal_amount` of the principal + reserve lovelace |
| Active | `Address(Script(loan_policy), Some(Inline(Script(stake_hash))))` | state token + `collateral_lovelace + reserve` lovelace |
| Ended | same base address as Active | state token + reserve, plus the principal (`Proceeds`) or the collateral lovelace (`Collateral`) |

Every Offer sits at one enterprise address, so an indexer finds new positions there (Yaci Store has no policy query); Active and Ended addresses are computable from the position id. No reference script on a position output; inline datum always; nothing else in the value (no other policy, no other token of the loan policy). The reserve is the Offer's lovelace at Create and never changes until Close.

### 1.6 Transaction shapes

Every row below is a transaction the SDK builds (section 3) and the validators check (STATE_MACHINES.md has the rule ids). "Wallet" = the caller's UTxOs, change and collateral. Times are POSIX ms; "lower" / "upper" are the validity range bounds (upper is exclusive on the ledger).

```mermaid
sequenceDiagram
  autonumber
  participant L as Lender side
  participant B as Borrower side
  participant P as Position UTxO (loan script)
  participant S as Stake account (stake script)
  participant T as Treasury
  L->>P: Create (mint state + lender token, Offer)
  L->>S: register + delegate pool (same tx)
  B->>P: Take (mint borrower token, Active, collateral in)
  B->>S: vote delegation (optional, same tx)
  S-->>S: rewards accrue (about 4 epochs after Take)
  L->>S: Withdraw (90% anywhere / to rewards_to, 10% to T)
  S->>T: treasury share (tagged)
  B->>P: Repay (burn borrower token, principal in, collateral out)
  B->>S: vote = AlwaysAbstain (same tx)
  P-->>P: KeepLending: Offer again (cycle + 1) / else Ended
  L->>P: Close (burn state + lender token, take everything)
  L->>S: withdraw all + deregister (same tx)
```

| Action | Script inputs and redeemers | Reference inputs | Mint (loan policy) | Outputs at the loan script | Other required parts | Validity |
|---|---|---|---|---|---|---|
| **Create** | none | Settings | `Create { seed }`: +1 state, +1 lender | one Offer `{ cycle: 0, expires_at }` (1.5) | `seed` spent; cert `RegisterCredential(Script(stake_hash), deposit)` [`Certify`]; cert `DelegateCredential(.., DelegateBlockProduction(pool))` [`Certify`] (or one `RegisterAndDelegateCredential`) | any (`expires_at` is not checked on-chain; the SDK refuses one under `SUBMIT_MARGIN_MS` ahead) |
| **Take** | Offer [`Take`] | Settings, price record, loan ref script | `ByPosition`: +1 borrower token of `cycle` | one Active `{ terms, cycle, collateral_lovelace, opened_at: upper, due, clock }` | principal and borrower token anywhere; open fee output to treasury tagged with `position_id` if the fee > 0 (always 0 in v1 presets); optional cert `DelegateCredential(.., DelegateVote(drep))` [`Certify`] | `upper <= expires_at`; `upper - lower <= max_validity_ms`; `as_of <= lower`, `lower - as_of <= max_price_age_ms` |
| **Repay** | Active [`Repay`] | loan ref script | `ByPosition`: −1 borrower token of `cycle` | KeepLending and `upper < until`: Offer `{ cycle + 1, expires_at: until }` at the enterprise address holding principal + reserve. Else `proceeds_to = Some(a)`: Ended `Nothing` (reserve only). Else Ended `Proceeds` (principal + reserve) | `proceeds_to = Some(a)` and not reposting: an output to `a` with ≥ `principal_amount` of the principal, only principal + ADA, tagged; cert `DelegateCredential(.., DelegateVote(AlwaysAbstain))` [`Certify`]; collateral anywhere | `due` is `Some`; `lower >= due - repay_window_ms`; `upper <= due + grace_ms` |
| **ClaimDefault** | Active [`ClaimDefault`] | loan ref script | none | `proceeds_to = Some(a)`: Ended `Nothing`; else Ended `Collateral` (collateral + reserve) | lender token present unless `proceeds_to = Some(a)`; with `Some(a)` an output to `a` with ≥ `collateral_lovelace`, ADA only, tagged | `due` is `Some`; `lower >= due + grace_ms` |
| **GiveNotice** | Active, Renewable, `due = None` [`GiveNotice`] | loan ref script | none | same address, same value, datum with `due = Some(d)` | lender token or the current borrower token present | upper finite; `d` = first `opened_at + k × term_ms` (k ≥ 1) with `d >= upper + notice_ms` |
| **SetPayouts** | Offer / Active / Ended [`SetPayouts`] | loan ref script | none | same address, same value, datum identical except `terms.rewards_to`, `terms.proceeds_to` | lender token present; each `Some(a)` payable (28-byte hashes) and not the loan script | any |
| **Close** | Offer / Ended [`Close`] | loan ref script | `ByPosition`: −1 state, −1 lender | none | cert `UnregisterCredential(Script(stake_hash), refund)` [`Certify`]; withdrawal of the whole balance [`Withdraw`] if > 0, with its treasury share | any |
| **Withdraw** | none | the position UTxO (or spent, at Close), Settings | none | none | withdrawal `(Script(stake_hash), whole balance)` [`Withdraw`]; treasury output at Settings `treasury_address` with ≥ `ceil(amount × treasury_share_bps / 10_000)` lovelace, tagged with `stake_hash` (none needed when that is 0); `rewards_to = None`: lender token present; `Some(a)`: anyone, output to `a` with ≥ `amount − treasury share` tagged with `position_id`. Only ADA-only outputs count toward the payee or the treasury (review 2, SM-S11) | any |
| **Change pool** | none | none | none | none | cert `DelegateCredential(.., DelegateBlockProduction(pool))` [`Certify`]; lender token present | any |
| **Change vote** | none | the Active position UTxO | none | none | cert `DelegateCredential(.., DelegateVote(drep))` [`Certify`]; the current borrower token present | any |
| **Transfer** | none | none | none | none | plain payment of one token to an address | any |
| **Price propose / apply** | price record [`Propose { out_ix }` / `Apply { out_ix }`] | none | none | (price script) | withdrawal of 0 from the admin script [redeemer `Data` unit], `members` signatures ≥ `threshold` | apply: `lower >= next_apply` |

Off-chain conventions on top of the on-chain minimums: the treasury share is paid as `max(ceil(amount × share / 10_000), 1 ADA)` (a smaller output is below min-ADA; the lender side covers the difference); the reserve is the min-ADA of the Offer output rounded up to a whole ADA; the stake deposit (2 ADA on all our networks; read `stakeAddressDeposit` from protocol parameters) is paid by the lender at Create and refunded to whoever builds Close.

Every transaction spends at most one position. Several withdrawals for different positions may share one transaction (a keeper batch): each has its own tags, so no output counts twice.

## 2. Deployment file

`deployments/<network>.json`, network `devnet` | `preview` | `preprod`. Committed for preview and preprod, gitignored for the devnet. Written by the SDK's `deploy`, read by everyone else.

```json
{
  "version": 1,
  "network": "devnet",
  "deployedAt": "2026-12-13T10:00:00Z",
  "dayMs": 60000,
  "loan": {
    "scriptHash": "hex28", "policyId": "hex28 (same)", "address": "addr_test1w... (enterprise)",
    "referenceScript": { "txHash": "hex32", "outputIndex": 0 }
  },
  "stake": { "template": { "prefix": "hex", "middle": "hex", "suffix": "hex" } },
  "settings": { "scriptHash": "hex28", "address": "addr_test1w...", "policyId": "hex28", "tokenName": "hex" },
  "price": { "scriptHash": "hex28", "address": "addr_test1w...", "policyId": "hex28", "tokenName": "hex", "applyDelayMs": 0 },
  "admin": { "scriptHash": "hex28", "rewardAddress": "stake_test1...", "members": ["hex28"], "threshold": 1,
             "referenceScript": { "txHash": "hex32", "outputIndex": 0 } },
  "priceAdmin": { "scriptHash": "hex28", "rewardAddress": "stake_test1...", "members": ["hex28"], "threshold": 1,
                  "referenceScript": { "txHash": "hex32", "outputIndex": 0 } },
  "principal": { "policyId": "hex28", "assetName": "hex", "ticker": "tUSDC", "decimals": 6 },
  "treasury": "addr_test1...",
  "params": {
    "minPrincipal": "1000000", "minDurationMs": 120000, "maxDurationMs": 21900000,
    "feeFixedPpm": 0, "feePerYearPpm": 0, "repayWindowMs": 60000, "graceMs": 60000, "maxValidityMs": 600000,
    "minRatioBps": 25000, "maxRatioBps": 50000, "maxPriceAgeMs": 900000,
    "minPrice": { "num": "10000", "den": "1" }, "maxPrice": { "num": "100000000", "den": "1" },
    "noticeMs": 120000, "treasuryShareBps": 1000
  }
}
```

`priceAdmin` (external review 2, accepted at integration) is the price record's own M-of-N admin script, whose members are never members of `admin`; propose and apply of the price spend its withdraw-zero. Files written before it have none: then `admin` governs the price record too. `params` is what was deployed; the live values are always the Settings datum (`GET /api/config`). Integers that can exceed 2^53 are decimal strings.

## 3. SDK (`coredano-off-chain`)

Browser-safe entry `coredano-off-chain` (no `fs`, no `process`); Node-only helpers in `coredano-off-chain/node`. Sources stay under `off-chain/src/yieldloan/` (1c decides the files). Amounts are `bigint`, times are POSIX ms `number`, hashes are lowercase hex, addresses are bech32. MeshJS pinned at 2.0.1.

### 3.1 Types

```ts
type Network = "devnet" | "preview" | "preprod";
type Hex = string;
type Unit = string;                                  // policyId + assetName, hex
interface UtxoRef { txHash: Hex; outputIndex: number }
interface AssetId { policyId: Hex; assetName: Hex }

type EndOfTerm = { kind: "payBack" } | { kind: "keepLending"; until: number } | { kind: "renewable" };
interface LoanTerms {
  principal: AssetId; principalAmount: bigint; ratioBps: number; minCollateralLovelace: bigint;
  termMs: number; end: EndOfTerm; rewardsTo: string | null; proceedsTo: string | null;
}
interface LoanClock { repayWindowMs: number; graceMs: number; noticeMs: number }
type Holding = "nothing" | "proceeds" | "collateral";
type PositionDatum =
  | { state: "offer"; terms: LoanTerms; cycle: number; expiresAt: number }
  | { state: "active"; terms: LoanTerms; cycle: number; collateralLovelace: bigint; openedAt: number;
      due: number | null; clock: LoanClock }
  | { state: "ended"; terms: LoanTerms; cycle: number; holds: Holding };
interface Fraction { num: bigint; den: bigint }
interface ProtocolSettings {
  version: number; principal: AssetId; minPrincipal: bigint; minDurationMs: number; maxDurationMs: number;
  feeFixedPpm: number; feePerYearPpm: number; repayWindowMs: number; graceMs: number; maxValidityMs: number;
  treasuryAddress: string; paused: boolean;
  minRatioBps: number; maxRatioBps: number; priceNft: AssetId; maxPriceAgeMs: number;
  minPrice: Fraction; maxPrice: Fraction; noticeMs: number; treasuryShareBps: number;
}
interface PriceRecord { num: bigint; den: bigint; asOf: number }
interface StakeTemplate { prefix: Hex; middle: Hex; suffix: Hex }

/** A position as read from its live UTxO. */
interface Position {
  id: Hex; utxo: UtxoRef; address: string; datum: PositionDatum;
  lovelace: bigint; principalHeld: bigint; reserveLovelace: bigint;
  units: { state: Unit; lender: Unit; borrower: Unit | null };   // borrower: the current cycle's, Active only
  stake: { scriptHash: Hex; rewardAddress: string };
}

type Phase =
  | "waiting"        // Offer, now < expiresAt
  | "expired"        // Offer, now >= expiresAt (only Close or SetPayouts)
  | "running"        // Active Renewable, due = null: renews every term, no repayment possible
  | "before-window"  // Active, now < due - repayWindowMs
  | "repay-window"   // due - repayWindowMs <= now < due
  | "grace"          // due <= now < due + graceMs (still repayable)
  | "claimable"      // now >= due + graceMs
  | "ended"          // Ended (look at holds)
  | "closed";        // backend only: the state token was burned

type ActionId =
  | "take" | "repay" | "claim" | "giveNotice" | "setPayouts" | "close"
  | "withdraw" | "changePool" | "changeVote" | "transfer";
type DRep = { alwaysAbstain: null } | { alwaysNoConfidence: null } | { dRepId: string };
```

### 3.2 Pure functions (no chain access)

```ts
// codecs: Mesh Data in JSON form ({ constructor, fields } / { bytes } / { int } / { list }); decoders throw DataError
encodePositionDatum(d: PositionDatum, network: Network): Data;   decodePositionDatum(data: Data, network: Network): PositionDatum
encodeLoanTerms(t: LoanTerms, network): Data;                     decodeLoanTerms(data, network): LoanTerms
encodeProtocolSettings(s: ProtocolSettings, network): Data;       decodeProtocolSettings(data, network): ProtocolSettings
encodePriceRecord(p: PriceRecord): Data;                          decodePriceRecord(data): PriceRecord
encodeSettingsDatum(current: Data, next?: Data | null, nextApply?: number | null): Data;  decodeSettingsDatum(data): { current: Data; next: Data | null; nextApply: number | null }
encodeStakeTemplate(t: StakeTemplate): Data
spendRedeemer(a: "take" | "repay" | "claimDefault" | "giveNotice" | "setPayouts" | "close"): Data
mintRedeemer(a: { create: UtxoRef } | "byPosition"): Data
stakeRedeemer(a: "certify" | "withdraw"): Data
payoutTag(positionId: Hex): Data;   treasuryTag(stakeHash: Hex): Data

// identifiers and scripts
positionIdOf(seed: UtxoRef): Hex
stateTokenName(id: Hex): Hex;  lenderTokenName(id: Hex): Hex;  borrowerTokenName(id: Hex, cycle: number): Hex
stakeTemplateOf(blueprint: Blueprint, settingsNft: AssetId): StakeTemplate     // section 1.4, self-checking
stakeScript(deployment: Deployment, id: Hex): { cbor: Hex; hash: Hex; rewardAddress: string }
positionAddress(deployment: Deployment, id: Hex, state: "offer" | "active" | "ended"): string
loanScript(deployment): { cbor: Hex; hash: Hex; address: string }

// money and time
collateralFor(terms: LoanTerms, price: PriceRecord): bigint
  // max(minCollateralLovelace, ceil(principalAmount * ratioBps * 1_000_000 * den / (10_000 * num)))
protocolFee(settings: ProtocolSettings, terms: LoanTerms): bigint      // 0 with v1 presets
treasuryShareMin(amount: bigint, shareBps: number): bigint            // on-chain minimum, ceil
treasuryShare(amount: bigint, shareBps: number): bigint               // what the SDK pays: max(min, 1 ADA); 0 when amount is 0
dueAtTake(terms: LoanTerms, openedAt: number): number | null           // openedAt + termMs, null for renewable
repayWindow(d: PositionDatum): { from: number; to: number } | null    // [due - window, due + grace)
claimFrom(d: PositionDatum): number | null                             // due + grace
nextPeriodEnd(d: PositionDatum, now: number): number | null            // renewable without notice
noticeDue(d: PositionDatum, upperBound: number): number                // what GiveNotice would set
phaseOf(d: PositionDatum, now: number): Phase
availableActions(p: Position, now: number, holds: { lender: boolean; borrower: boolean }): ActionId[]
dayMs(network: Network): number;  termMsForDays(days: number, network: Network): number
TERM_PRESETS_DAYS = [30, 90, 180];  RATIO_PRESETS_BPS = [25_000, 30_000, 40_000]
SUBMIT_MARGIN_MS = 60_000
```

### 3.3 Chain reads

```ts
interface Ctx { deployment: Deployment; fetcher: IFetcher; evaluator?: IEvaluator; network: Network; now?: () => number }
readSettings(ctx): Promise<{ settings: ProtocolSettings; utxo: UTxO }>          // by NFT; throws "not-deployed"
readPrice(ctx): Promise<{ price: PriceRecord; utxo: UTxO; next: PriceRecord | null; nextApply: number | null }>
readPosition(ctx, id: Hex): Promise<Position | null>    // live UTxO holding the state token; null once closed
decodePosition(utxo: UTxO, deployment): Position | null // null for anything that is not an authentic position
decodeSettings(utxo, deployment): ProtocolSettings | null;  decodePrice(utxo, deployment): PriceRecord | null
readStakeAccount(ctx, id: Hex): Promise<{ registered: boolean; withdrawable: bigint; pool: string | null; drep: string | null }>
```

### 3.4 Builders (one per action of spec 4.1 and 4.2)

Every builder reads live chain state (it re-reads the position by id, so a stale view never builds a bad transaction), checks the same guards as the validator, and returns an unsigned transaction or throws `YieldLoanError`. The caller signs (partial sign) and submits (`POST /api/submit` or the wallet).

```ts
interface WalletInput { walletAddress: string; walletUtxos: UTxO[]; collateralUtxo: UTxO }
interface BuiltTx { cbor: Hex; positionId: Hex; validFrom: number | null; validTo: number | null }

buildCreate(ctx, w: WalletInput & { terms: LoanTerms; expiresAt: number; pool: string; lenderTokenTo?: string }): Promise<BuiltTx>
buildTake(ctx, w & { positionId: Hex; drep?: DRep | null; principalTo?: string; borrowerTokenTo?: string }): Promise<BuiltTx>
buildRepay(ctx, w & { positionId: Hex; collateralTo?: string }): Promise<BuiltTx>
buildClaimDefault(ctx, w & { positionId: Hex }): Promise<BuiltTx>
buildGiveNotice(ctx, w & { positionId: Hex; as: "lender" | "borrower" }): Promise<BuiltTx>
buildSetPayouts(ctx, w & { positionId: Hex; rewardsTo: string | null; proceedsTo: string | null }): Promise<BuiltTx>
buildClose(ctx, w & { positionId: Hex; to?: string }): Promise<BuiltTx>          // withdraws everything (with treasury share), deregisters
buildWithdrawRewards(ctx, w & { positionId: Hex; to?: string }): Promise<BuiltTx>  // to: rewardsTo = null only
buildDelegatePool(ctx, w & { positionId: Hex; pool: string }): Promise<BuiltTx>
buildDelegateVote(ctx, w & { positionId: Hex; drep: DRep }): Promise<BuiltTx>
buildTransfer(ctx, w & { unit: Unit; to: string }): Promise<BuiltTx>              // positionId of the token's position
buildProposePrice(ctx, w & { record: PriceRecord; signers: Hex[] }): Promise<BuiltTx>   // signers: admin member key hashes
buildApplyPrice(ctx, w & { signers: Hex[] }): Promise<BuiltTx>
```

Default destinations: `principalTo`, `borrowerTokenTo`, `lenderTokenTo`, `collateralTo`, `to` default to `walletAddress`. Validity ranges stay inside the node's forecast horizon and leave at least `SUBMIT_MARGIN_MS` to submit (stage 1 rule, unchanged). Repay's upper bound may equal `due + grace` (exclusive bound).

MeshJS 2.0.1 workarounds (proven by the vote trial, STATE_MACHINES.md section 4): push a combined `StakeAndVoteDelegation` certificate into `meshTxBuilderBody.certificates` by hand; when a DRep key is registered (demo only) add its witness with `signTxWitnesses`.

### 3.5 Errors

```ts
class YieldLoanError extends Error { code: ErrorCode; retryAt: number | null }
class DataError extends Error {}   // a datum or redeemer that does not decode
```

| `code` | When | UI copy (spec section 10) |
|---|---|---|
| `paused` | Create or Take while Settings is paused | "New loans are paused. Existing loans are not affected." |
| `not-deployed` | no Settings, price or loan script found | "The protocol is not deployed on this network." |
| `bad-terms` | terms outside Settings bounds, unpayable payout address | "These terms are outside the allowed range: {detail}." |
| `gone` | the position UTxO is spent or the position is closed | "This offer was taken by someone else. Refresh." / "This position is closed." |
| `wrong-state` | the action does not apply to the current state | "This position is {phase}; {action} is not possible." |
| `not-holder` | the wallet does not hold the needed token | "You need the {lender / borrower} token for this." |
| `expired` | Take at or after `expiresAt` (minus the submit margin) | "This offer expired." |
| `too-early` | Repay before the window, Claim before `due + grace`; `retryAt` set | "Repayment opens on {date}." / "You can claim on {date}." |
| `too-late` | Repay at or after `due + grace` (minus the margin), KeepLending after `until` is not an error | "Repayment closed; the lender may claim." |
| `price-stale` | price older than `maxPriceAgeMs` (or would be by submit); `retryAt` = next update estimate | "The price is being updated. Try again in a minute." |
| `price-out-of-bounds` | price outside `[minPrice, maxPrice]` | "The published price is outside the safe range; new loans are on hold." |
| `notice-given` | GiveNotice when `due` is set | "Notice was already given; due {date}." |
| `not-renewable` | GiveNotice on a non-Renewable loan | "Only renewable loans take notice." |
| `insufficient-funds` | wallet lacks principal / ADA / deposit | "Not enough {asset}: you need {amount}." |
| `no-collateral-utxo` | no pure-ADA UTxO of ≥ 5 ADA for script collateral | "Add a small ADA-only UTxO (5 ADA) to your wallet." |
| `chain` | provider or evaluation failure | "The chain did not answer. Try again." |

### 3.6 Node-only (`coredano-off-chain/node`)

```ts
deploy(network: Network, opts?: { admin?: { members: Hex[]; threshold: number }; params?: Partial<Params> }): Promise<Deployment>   // section 1.1 order; writes deployments/<network>.json
faucet(deployment, address: string, amounts: { usdc: bigint; lovelace?: bigint }): Promise<string>   // deployer-signed mint (demo seeding, tests)
openFaucet(deployment, env?): Promise<{ address; balance(): Promise<{ lovelace; usdc }>; send(address, { usdc; lovelace? }): Promise<string> }>   // FAUCET_MNEMONIC wallet, sends only; refuses mainnet and non-test addresses
fetchAdaPrice(sources: string[], principal: { decimals: number }): Promise<{ record: PriceRecord; quotes: { source: string; usd: number }[] }>  // median of ≥ 2 sources
updatePriceOnce(ctx, signer: { mnemonic: string }, opts: { moveBps: number; refreshMs: number }): Promise<{ action: "none" | "proposed" | "applied"; txHash?: string }>
```

The backend runs `updatePriceOnce` on a timer (section 4); the SDK owns the transactions.

## 4. REST API (backend)

Base `http://localhost:${BACKEND_PORT}/api`. JSON only. **Amounts are decimal strings in base units** (`"494000000"`); **times are POSIX ms numbers**; hashes hex; addresses bech32. Errors: `{ "error": { "code": string, "message": string } }` with a 4xx/5xx status. Every list carries `syncing: boolean` (true unless the indexer is `synced`). "Now" for phases is the chain's clock (the last tip's time, advanced by wall time since it was seen).

### 4.1 Shared view types

```ts
interface TermsView {
  principal: { policyId; assetName; ticker; decimals }; principalAmount: string; ratioBps: number;
  minCollateralLovelace: string; termMs: number; termDays: number | null;   // termDays: when termMs is a whole number of network days
  end: { kind: "payBack" } | { kind: "keepLending"; until: number } | { kind: "renewable" };
  rewardsTo: string | null; proceedsTo: string | null;
}
interface RiskView { label: "safe" | "balanced" | "aggressive"; defaultPct: number; lossPa: number;
                     fallCoveredPct: number; worstFallPct: number }      // from docs/v1/backtest/risk.json
interface StakeSummary { scriptHash: string; rewardAddress: string; registered: boolean; pool: string | null;
                         drep: string | null;   // "abstain" | "no-confidence" | drep1... | null
                         withdrawableLovelace: string; earnedLovelace: string; withdrawnLovelace: string }

interface PositionView {
  id: string;
  state: "offer" | "active" | "ended" | "closed";
  phase: Phase;                                  // section 3.1
  outcome: "repaid" | "defaulted" | "cancelled" | null;   // how the last loan / the offer ended (from events)
  utxo: { txHash: string; outputIndex: number } | null;   // null once closed
  terms: TermsView;
  cycle: number;
  expiresAt: number | null;                      // offer
  collateralLovelace: string | null;             // active
  openedAt: number | null; due: number | null;   // active
  repayFrom: number | null; claimFrom: number | null;     // due - window, due + grace
  renewal: { nextPeriodEnd: number; noticeBy: number } | null;   // renewable, no notice yet
  clock: { repayWindowMs: number; graceMs: number; noticeMs: number } | null;
  holds: "nothing" | "proceeds" | "collateral" | null;    // ended
  value: { lovelace: string; principal: string }; reserveLovelace: string;
  units: { state: string; lender: string; borrower: string | null };
  holders: { lender: string | null; borrower: string | null };   // address holding the token, when the indexer knows it
  stake: StakeSummary;
  risk: RiskView | null;                         // null when (ratio, termDays) is not a preset
  estYieldPct: number | null;                    // stakingRateEstimatePct × ratio, "about X% a year in ADA while lent"
  actions: { lender: ActionId[]; borrower: ActionId[]; anyone: ActionId[] };   // possible now (availableActions)
  updatedAt: number;
}
interface EventView {
  type: "created" | "taken" | "repaid" | "reposted" | "claimed" | "notice" | "payouts" | "closed"
      | "withdrawn" | "pool" | "vote" | "transferred";
  txHash: string; time: number; cycle: number; detail: Record<string, string | number | null>;
}
interface PriceView {
  num: string; den: string; asOf: number; adaPrice: number;   // principal per ADA, human units
  ageMs: number; fresh: boolean; maxAgeMs: number;
  pending: { num: string; den: string; applyAt: number } | null;
  source: "protocol";
}
```

### 4.2 Endpoints

| Method and path | Response |
|---|---|
| `GET /api/health` | `{ ok, network, tip: { slot, time } \| null, indexer: IndexerReport, priceUpdater: { state: "off" \| "ok" \| "error", lastRunAt, lastError } }` |
| `GET /api/config` | `{ network, dayMs, deployment, settings: SettingsView, presets: { termDays: [30,90,180], ratioBps: [25000,30000,40000] }, risk: RiskTable, stakingRateEstimatePct, epochLengthMs, explorerUrl \| null }` (`RiskTable` = the `rows` of risk.json, camelCased; `SettingsView` = `ProtocolSettings` with bigints as strings) |
| `GET /api/price` | `PriceView`, or `null` before the first record is indexed (a normal state; the app treats it like a stale price) |
| `GET /api/offers?ratio=&termDays=&end=&minAmount=&maxAmount=` | `{ offers: OfferRow[], price: PriceView \| null, syncing }`; `OfferRow = PositionView & { quote: { collateralLovelace: string; priceAsOf: number } \| null }` (phase `waiting` only; `quote` null without a fresh price) |
| `GET /api/positions?state=&limit=&cursor=` | `{ positions: PositionView[], next: string \| null, syncing }` |
| `GET /api/positions/:id` | `PositionView & { events: EventView[] }`, 404 `not_found` |
| `GET /api/positions/:id/stake` | `StakeSummary & { perEpoch: { epoch, lovelace }[], withdrawals: { txHash, time, lovelace, treasuryLovelace }[], firstRewardEpoch: number \| null }` |
| `GET /api/portfolio?address=<bech32>` (repeat `address` up to 20) | `{ items: PortfolioItem[], syncing }` |
| `GET /api/pools` | `{ pools: { id: string /* pool1... */; hex: string; ticker: string \| null }[] }`; the protocol's default pool (`DEFAULT_POOL`) first, then by id. The app delegates new offers to `pools[0]` (no picker) |
| `GET /api/stats` | `{ offeredPrincipal, lockedLovelace, activeLoans, repaidLoans, defaultedLoans, treasuryLovelace, syncing }` |
| `GET /api/faucet?address=` (address optional) | `FaucetStatus` (below); 200 on every network, `enabled: false` where there is no faucet |
| `POST /api/faucet` `{ address, asset: "usdc" \| "ada" }` (`asset` defaults to `"usdc"`, the stage 1 body) | `{ asset, txHash, amount }`; errors below |
| `POST /api/submit` `{ cbor }` | stage 1 behaviour and errors, unchanged |
| `GET /api/chain/*` | stage 1 keyless Blockfrost-compatible proxy, allowlist extended with `accounts/{stake}` and `accounts/{stake}/rewards` |
| `GET /api/market/ada-price?days=`, `GET /api/market/staking-yield?epochs=` | stage 1, unchanged (charts only; never used for loan math) |

```ts
interface FaucetStatus {             // test funds (README, Test funds); never on mainnet
  network: string; enabled: boolean; cooldownSeconds: number;
  usdc: { amount: string; ticker: string; decimals: number; available: boolean; nextClaimAt: number | null };
  ada:  { amount: string; available: boolean; nextClaimAt: number | null;
          externalUrl: string | null };   // preview / preprod: the official testnet faucet; null on the devnet
}
```

Faucet errors: 400 `bad_request` (not a test-network payment address, unknown asset), 404 `faucet_disabled` (not a test network), 409 `use_external_faucet` (tADA with `FAUCET_ADA_AMOUNT=0`; the message carries the URL), 429 `rate_limited` (with `Retry-After`; `nextClaimAt` in GET says until when), 503 `not_deployed` / `faucet_unavailable` (no `FAUCET_MNEMONIC`) / `faucet_empty` / `chain_unavailable`, 504 `faucet_timeout`, 502 `faucet_failed`. A failed send does not use up the claim.

```ts
interface PortfolioItem {
  side: "lender" | "borrower";
  unit: string; heldBy: string;          // which of the given addresses holds it
  positionId: string;
  cycle: number | null;                  // borrower tokens: the cycle the token was minted for
  current: boolean;                      // borrower: true only for the live cycle (false = repaid or orphaned by a default)
  position: PositionView;
}
```

A borrower token's position is found through the indexer's record of every Take (`borrower name → (position id, cycle)`); the name is not invertible. An orphaned borrower token (after a default) is listed with `current: false` and the position, so its card can say "Defaulted: the lender took the ADA" instead of vanishing.

Errors the backend adds: 400 `bad_request` (validation), 404 `not_found`, 503 `price_unavailable`, 503 `chain_unavailable`, 503 `syncing` (never: lists answer with `syncing: true` instead).

Keeper (optional, `KEEPER_ENABLED`): for each position with `rewardsTo = Some(a)` and a withdrawable balance ≥ `KEEPER_MIN_LOVELACE`, build and submit `buildWithdrawRewards` from the keeper wallet.

## 5. Frontend contracts

- Data comes only from section 4 (and the wallet). The mock API (`VITE_API_MOCKS`) serves the same shapes; its risk table is imported from `docs/v1/backtest/risk.json`, never typed.
- Presets and labels come from `GET /api/config` (`presets`, `risk`, `dayMs`). Term chips show days; on the devnet a footnote says "1 day = 1 minute on the devnet".
- A screen state per `Phase` and per `holds` / `outcome` (spec 7, last bullet). Notices map: `repay-window` → "Repayment window open"; `before-window` within 2 × repay window → "Due soon"; event `repaid` / `reposted` → "Repaid" / "Repaid and reposted"; `outcome: defaulted` → "Defaulted"; `waiting` older than a day → "Offer still waiting"; event `notice` → "Notice given".
- Buttons come from `actions` and the wallet's tokens; a disabled button says why (`repayFrom`, `claimFrom`, `renewal.noticeBy`).

## 6. Networks and time

| Value | devnet | preview / preprod |
|---|---|---|
| `dayMs` (what "a day" means for presets) | 60_000 (1 day = 1 minute) | 86_400_000 |
| Epoch | 60 s | 1 day (preview) / 5 days (preprod) |
| Term presets (`termMs`) | 30 / 90 / 180 min | 30 / 90 / 180 days |
| `min_duration_ms` / `max_duration_ms` | 120_000 / 21_900_000 (2 min / 365 min) | 1_209_600_000 / 31_536_000_000 (14 d / 365 d) |
| `repay_window_ms` / `grace_ms` | 60_000 / 60_000 | 604_800_000 / 259_200_000 (7 d / 3 d) |
| `notice_ms` | 120_000 | 1_209_600_000 (14 d) |
| `max_validity_ms` | 600_000 | 3_600_000 |
| `max_price_age_ms` | 900_000 | 3_600_000 |
| Price refresh / move threshold | 300_000 ms / 50 bps | 300_000 ms / 50 bps |
| `min_price` / `max_price` (tUSDC units per ADA, 6 decimals) | 10_000 / 100_000_000 (0.01 to 100 USD) | same |
| `min_ratio_bps` / `max_ratio_bps` / `treasury_share_bps` | 25_000 / 50_000 / 1_000 | same |
| `min_principal` | 1_000_000 (1 tUSDC) | same |
| Admin | 1-of-1 (deployer key) | 2-of-3 if time allows, else 1-of-1 |
| Price `apply_delay_ms` | 0 | 300_000 (5 min) |
| Settings `apply_delay_ms` | 0 | 86_400_000 (1 day) |
| Price admin | its own key (`PRICE_SIGNER_MNEMONIC`), 1-of-1 | same |
| Fees | 0 / 0 | 0 / 0 |

The devnet compresses the windows more than the terms (window 1 min, notice 2 min, terms from 2 min) so end-to-end tests run in minutes: tests use `termMs` of 2 to 3 minutes through the SDK; the demo uses the presets. Rewards on the devnet appear about 4 epochs (4 minutes) after the collateral lands (vote trial: funded in epoch 69, rewards in epoch 73).

## 7. Environment

The root `.env` (from `.env.example`; never commit a filled one). Stage 1 keys keep their meaning: `CARDANO_NETWORK` (`devnet` | `preview` | `preprod`), `INDEXER_URL`, `BLOCKFROST_PROJECT_ID`, `YACI_ADMIN_URL`, `BACKEND_PORT`, `BACKEND_DATA_DIR`, `FRONTEND_ORIGIN`, `POLL_INTERVAL_MS`, `REWARDS_REFRESH_MS`, `STAKING_REFRESH_MS`, `LOG_LEVEL`, `VITE_BACKEND_URL`, `VITE_NETWORK`, `VITE_API_MOCKS`, `VITE_DEMO_WALLETS`, `DEPLOYER_MNEMONIC` (in `off-chain/.env`, gitignored).

New in v1:

| Key | Default | Use |
|---|---|---|
| `PRICE_UPDATER` | `on` on devnet, `off` elsewhere | backend runs `updatePriceOnce` |
| `PRICE_SOURCES` | `coingecko,binance,kraken` | at least two answering sources, median |
| `PRICE_REFRESH_MS` | `300000` | propose at least this often |
| `PRICE_MOVE_BPS` | `50` | propose sooner when the price moves this much |
| `PRICE_SIGNER_MNEMONIC` | none (`keygen` writes it to `off-chain/.env`) | the price record's own admin key (`priceAdmin`, 1-of-1): deploy launches the record with it, and it signs every price propose / apply (backend only, never the browser). Never the deployer key, never a protocol admin member (external review 2) |
| `PRICE_FIXED_USD` | blank | devnet/offline: publish this fixed ADA price instead of fetching |
| `KEEPER_ENABLED`, `KEEPER_INTERVAL_MS`, `KEEPER_MIN_LOVELACE`, `KEEPER_MNEMONIC` | `off`, `60000`, `2000000`, blank | optional reward keeper |
| `STAKING_RATE_ESTIMATE_PCT` | `2.1` | lender yield estimate shown in the app |
| `ADMIN_MEMBERS`, `ADMIN_THRESHOLD` | deployer key hash, `1` | deploy: the admin script |
| `FAUCET_MNEMONIC` | none (`keygen` writes it to `off-chain/.env`) | the test-funds faucet wallet: only sends tUSDC (pre-funded by the deployer) and tADA; never the deployer's or the price signer's key |
| `FAUCET_USDC_AMOUNT`, `FAUCET_ADA_AMOUNT` | `500`; `1000` devnet, `0` elsewhere | whole units per claim; tADA `0`: only the external faucet link |
| `FAUCET_COOLDOWN_SECONDS`, `FAUCET_CLAIMS_PER_IP` | `60` devnet, `21600` elsewhere; `1` | one claim per asset per address (and N per IP) in the window, persisted in SQLite |
| `DEPLOYMENT_FILE` | `deployments/<network>.json` | process env only; absolute or relative to the repo root, must end in `.json`. The SDK deploy writes it and the backend reads it, so a second deployment on one devnet keeps its own file (accepted at integration: demo IR-1) |

## 8. Ports and processes

A devnet demo of stage 1 runs on this machine during the build (devnet 8080 / 10000, backend 8787, frontend 5173). Streams never bind those ports and never start, stop or reset a devnet. During the v1 build every process a stream starts binds 5300–5399:

| Stream | Ports |
|---|---|
| 1c SDK (none needed) | |
| 1d Backend | 5310–5319 (`BACKEND_PORT=5310`) |
| 1e Frontend | 5320–5329 (Vite dev 5320, preview 5321) |
| 1f Demo / e2e | 5330–5349 (backend 5330, frontend 5331, Playwright 5332) |
| 2–3 Integration / verify | 5350–5369 |

Streams use the running devnet's APIs (`http://localhost:8080/api/v1`, top-ups via `http://localhost:10000`) with wallets they generate, and deploy their own copies of the scripts to it. The product defaults (8787, 5173) stay for users.
