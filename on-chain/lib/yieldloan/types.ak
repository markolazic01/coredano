//// YieldLoan v1 types: datums, redeemers, Settings, the price record and the
//// stake script. Types and constants only, no rules.
////
//// Source of truth: `spec/v1.md` section 4. The Plutus data shape of every
//// type here (constructor indexes, field order) is frozen in
//// `docs/v1/INTERFACES.md` section 1: the SDK codecs, the backend indexer and
//// the blueprint all depend on it. Change it only through an interface
//// request (`docs/v1/status/<stream>.md`).

use aiken/crypto.{ScriptHash}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

// ## Identifiers and token names

/// A native token, identified by its policy id and asset name.
pub type Asset {
  policy_id: PolicyId,
  asset_name: AssetName,
}

/// `blake2b_224(cbor.serialise(seed))`, where `seed` is the `OutputReference`
/// spent by the Create transaction. 28 bytes. Names the position, its tokens
/// and its stake script.
pub type PositionId =
  ByteArray

/// State token name = `state_prefix ++ position_id` (29 bytes). Always at the
/// loan script while the position exists.
pub const state_prefix: ByteArray = #"00"

/// Lender token name = `lender_prefix ++ position_id` (29 bytes). Minted at
/// Create, burned at Close. Its holder is the lender side.
pub const lender_prefix: ByteArray = #"01"

/// Borrower token name =
/// `borrower_prefix ++ blake2b_224(position_id ++ cbor.serialise(cycle))`
/// (29 bytes). Minted at Take, burned at Repay. A new name per cycle, so a
/// borrower token of an earlier loan can never act on a later one.
pub const borrower_prefix: ByteArray = #"02"

/// Basis points in one whole: a ratio of 30_000 bps is 300%.
pub const bps: Int = 10_000

/// Lovelace in one ADA, used by the collateral formula.
pub const lovelace_per_ada: Int = 1_000_000

// ## Position datum

/// What happens when a loan reaches the end of its term.
pub type EndOfTerm {
  /// Repayment ends the position (constructor 0).
  PayBack
  /// Repayment reposts the principal as a new Offer (cycle + 1,
  /// `expires_at = until`) while the repay transaction's upper bound is
  /// before `until`; after that it behaves as `PayBack` (constructor 1).
  KeepLending { until: Int }
  /// The loan renews every `term_ms` with the same borrower until either side
  /// gives notice (constructor 2).
  Renewable
}

/// Fixed by the lender at Create and copied unchanged into every loan of the
/// position. Only `rewards_to` and `proceeds_to` can change later, through
/// `SetPayouts`. Amounts in the asset's smallest unit, times in POSIX ms.
pub type LoanTerms {
  /// The stablecoin; equals Settings `principal_asset` at Create.
  principal_asset: Asset,
  /// Units lent, and the units repaid (v1 has no cash interest). > 0.
  principal_amount: Int,
  /// Collateral ratio in basis points, inside Settings
  /// `[min_ratio_bps, max_ratio_bps]`.
  ratio_bps: Int,
  /// The lender's floor: a loan never locks less, whatever the price. > 0.
  min_collateral_lovelace: Int,
  /// Loan term (for `Renewable`, the period), inside Settings
  /// `[min_duration_ms, max_duration_ms]`.
  term_ms: Int,
  end: EndOfTerm,
  /// `None`: rewards follow the lender token. `Some(a)`: anyone may withdraw;
  /// the payee share goes to `a`, tagged with the position id.
  rewards_to: Option<Address>,
  /// `None`: repayment or claimed collateral waits at the position for the
  /// lender token. `Some(a)`: it goes straight to `a`, tagged.
  proceeds_to: Option<Address>,
}

/// Window lengths copied from Settings into a loan when it is taken, so the
/// Settings admin can never move the dates of a running loan.
pub type LoanClock {
  /// Repayment opens at `due - repay_window_ms`.
  repay_window_ms: Int,
  /// Repayment closes, and claiming opens, at `due + grace_ms`.
  grace_ms: Int,
  /// `GiveNotice` sets `due` to the first period end at or after
  /// `tx upper bound + notice_ms`.
  notice_ms: Int,
}

/// What an ended position still holds for the lender side, besides its
/// reserve.
pub type Holding {
  /// Only the reserve (the payout went to `proceeds_to`) (constructor 0).
  Nothing
  /// The repaid principal (constructor 1).
  Proceeds
  /// The claimed collateral (constructor 2).
  Collateral
}

/// Inline datum of the position UTxO (the one holding the state token).
pub type PositionDatum {
  /// Waiting for a borrower; holds the principal + reserve (constructor 0).
  Offer { terms: LoanTerms, cycle: Int, expires_at: Int }
  /// A loan is running; holds collateral + reserve, staked to the position's
  /// stake script (constructor 1).
  Active {
    terms: LoanTerms,
    cycle: Int,
    collateral_lovelace: Int,
    /// Upper bound of the Take transaction's validity range.
    opened_at: Int,
    /// `Some(opened_at + term_ms)` for `PayBack` and `KeepLending`; `None`
    /// for `Renewable` until notice is given.
    due: Option<Int>,
    clock: LoanClock,
  }
  /// No loan and no offer; waits for the lender side to Close
  /// (constructor 2).
  Ended { terms: LoanTerms, cycle: Int, holds: Holding }
}

// ## Loan validator redeemers

/// Redeemer of the loan script's spend handler. A transaction spends at most
/// one position UTxO.
pub type SpendAction {
  /// Offer -> Active (constructor 0).
  Take
  /// Active -> Offer (KeepLending, before `until`) or Ended (constructor 1).
  Repay
  /// Active -> Ended, at or after `due + grace_ms` (constructor 2).
  ClaimDefault
  /// Active (Renewable, `due = None`) -> Active with `due` set
  /// (constructor 3).
  GiveNotice
  /// Offer / Active / Ended -> same state, only `rewards_to` and
  /// `proceeds_to` changed (constructor 4).
  SetPayouts
  /// Offer / Ended -> gone: burns the state and lender tokens
  /// (constructor 5).
  Close
}

/// Redeemer of the loan script's mint handler.
pub type MintAction {
  /// Mint the state token and the lender token of a new position whose id is
  /// derived from `seed`, which the transaction spends (constructor 0).
  Create { seed: OutputReference }
  /// Every other mint or burn under the policy (borrower token at Take and
  /// Repay, state and lender tokens at Close). Passes only when the
  /// transaction spends a position UTxO, whose spend handler checks the exact
  /// mint (constructor 1).
  ByPosition
}

// ## Settings and price

/// A positive rational `num / den`.
pub type Fraction {
  num: Int,
  den: Int,
}

/// The `current` value of the ContractsLibrary Settings datum. Field order is
/// frozen: the stage 1 fields first, then the v1 additions.
pub type ProtocolSettings {
  /// Bumped on every change.
  version: Int,
  /// The only token that can be lent.
  principal_asset: Asset,
  /// Smallest `principal_amount` at Create.
  min_principal: Int,
  /// Shortest allowed `term_ms`.
  min_duration_ms: Int,
  /// Longest allowed `term_ms`.
  max_duration_ms: Int,
  /// Open fee, fixed part, ppm of the principal. 0 in every deployment.
  fee_fixed_ppm: Int,
  /// Open fee, per-year part, ppm of the principal per year. 0 in every
  /// deployment.
  fee_per_year_ppm: Int,
  /// Copied into `LoanClock` at Take.
  repay_window_ms: Int,
  /// Copied into `LoanClock` at Take.
  grace_ms: Int,
  /// Widest validity range a Take may use.
  max_validity_ms: Int,
  /// Receives the open fee (0) and the treasury share of every reward
  /// withdrawal.
  treasury_address: Address,
  /// Stops Create and Take only.
  paused: Bool,
  // v1 additions
  /// Lowest `ratio_bps` at Create (25_000).
  min_ratio_bps: Int,
  /// Highest `ratio_bps` at Create (50_000).
  max_ratio_bps: Int,
  /// The NFT that identifies the price record UTxO.
  price_nft: Asset,
  /// Oldest price a Take accepts: `tx lower bound - as_of <= max_price_age_ms`.
  max_price_age_ms: Int,
  /// Lowest admissible price (principal units per ADA).
  min_price: Fraction,
  /// Highest admissible price (principal units per ADA).
  max_price: Fraction,
  /// Copied into `LoanClock` at Take.
  notice_ms: Int,
  /// Treasury share of every reward withdrawal, in bps (1_000 = 10%).
  treasury_share_bps: Int,
}

/// The `current` value of the price record (a second ContractsLibrary
/// Settings instance): 1 ADA = `num / den` smallest units of the principal
/// asset, observed at `as_of` (POSIX ms).
pub type PriceRecord {
  num: Int,
  den: Int,
  as_of: Int,
}

// ## Stake script

/// Redeemer of the per-position stake script. The certificate or the
/// withdrawal says what is asked; the script checks who may ask it
/// (spec/v1.md 4.2).
pub type StakeAction {
  /// `publish` handler: register, delegate (pool, vote or both), deregister
  /// (constructor 0).
  Certify
  /// `withdraw` handler: withdraw the whole reward balance (constructor 1).
  Withdraw
}

/// The applied stake script with the two per-deployment holes cut out, so the
/// loan validator can compute a position's stake script hash:
///
/// `stake_hash = blake2b_224(prefix ++ loan_policy ++ middle ++ position_id ++ suffix)`
///
/// `prefix` starts with the Plutus V3 language tag `#"03"` and the CBOR
/// bytestring header of the applied script. The SDK derives the three pieces
/// from the blueprint (`docs/v1/INTERFACES.md` section 1.4).
pub type StakeTemplate {
  prefix: ByteArray,
  middle: ByteArray,
  suffix: ByteArray,
}

/// A stake script hash, as tagged on treasury outputs.
pub type StakeScriptHash =
  ScriptHash
