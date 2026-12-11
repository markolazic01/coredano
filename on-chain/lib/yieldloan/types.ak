//// YieldLoan datum, redeemer and settings types. See `spec/yieldloan.md`.

use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

/// A native token, identified by its policy id and asset name.
pub type Asset {
  policy_id: PolicyId,
  asset_name: AssetName,
}

/// The terms a lender fixes when creating an offer. Accepting an offer copies
/// them into the active loan unchanged, so "the terms did not change" is a
/// single equality check.
///
/// All amounts are in the asset's smallest unit and all times are in
/// milliseconds. The types do not bound the integers: the validator rejects
/// non-positive amounts and out-of-range durations when the offer is created.
pub type LoanTerms {
  /// Where the lender is paid, on repayment and on default.
  lender_address: Address,
  /// Stake credential the collateral UTxO must carry while the loan is active.
  /// A key pays the rewards to a wallet. A script lets a contract, such as a
  /// reward router, receive them.
  lender_stake: Credential,
  /// The token being lent.
  principal_asset: Asset,
  /// Units of the principal asset the borrower receives.
  principal_amount: Int,
  /// Units of the principal asset the lender is owed. At least
  /// `principal_amount`; the difference is the lender's cash premium.
  repay_amount: Int,
  /// Lovelace the borrower must lock as collateral.
  collateral_lovelace: Int,
  /// Loan term, counted from the moment the offer is accepted.
  duration_ms: Int,
}

/// Datum of a position UTxO. A position is either an open offer holding the
/// lender's principal, or an active loan holding the borrower's collateral.
pub type PositionDatum {
  Offer {
    terms: LoanTerms,
    /// Last moment the offer can be accepted (POSIX milliseconds).
    expires_at: Int,
  }
  Active {
    terms: LoanTerms,
    /// Where the collateral returns on repayment.
    borrower_address: Address,
    /// Lovelace that came with the offer UTxO. It rides along with the
    /// collateral and returns to the lender when the loan closes.
    reserve_lovelace: Int,
    /// Start of the repayment window (POSIX milliseconds).
    repay_from: Int,
    /// Maturity plus grace (POSIX milliseconds). Repayment must happen before
    /// it; from this moment on the lender may claim the collateral.
    default_from: Int,
  }
}

/// Redeemer of the spend handler.
pub type SpendAction {
  /// The lender withdraws an open offer.
  CancelOffer
  /// A borrower takes an open offer. `max_fee` caps the protocol fee the
  /// borrower agrees to pay, in units of the principal asset.
  AcceptOffer { max_fee: Int }
  /// The loan is repaid inside the repayment window.
  Repay
  /// The lender takes the collateral once the loan is in default.
  ClaimDefault
}

/// Redeemer of the mint handler.
pub type MintAction {
  /// Mint one position NFT. `seed` is a UTxO spent by the same transaction;
  /// the token name is derived from it, which makes the NFT unique.
  MintPosition { seed: OutputReference }
  /// Burn position NFTs. The spend handler decides when a position may close.
  BurnPosition
}

/// Protocol parameters. Stored as the `current` value of the ContractsLibrary
/// Settings UTxO and read through a reference input when an offer is created
/// or accepted. Open loans never read it again.
pub type ProtocolSettings {
  /// Bumped on every change.
  version: Int,
  /// The only token that can be lent.
  principal_asset: Asset,
  /// Smallest principal an offer may have.
  min_principal: Int,
  /// Shortest allowed loan term.
  min_duration_ms: Int,
  /// Longest allowed loan term.
  max_duration_ms: Int,
  /// Fixed part of the protocol fee, in parts per million of the principal.
  fee_fixed_ppm: Int,
  /// Part of the protocol fee that grows with the term, in parts per million
  /// of the principal per year.
  fee_per_year_ppm: Int,
  /// Length of the repayment window before maturity. Copied into each loan
  /// when it opens.
  repay_window_ms: Int,
  /// Grace period after maturity. Copied into each loan when it opens.
  grace_ms: Int,
  /// Widest validity range an accepting transaction may use.
  max_validity_ms: Int,
  /// Where the protocol fee is paid.
  treasury_address: Address,
  /// Stops new offers and new loans. Never blocks cancel, repay or claim.
  paused: Bool,
}
