//// Reading the protocol Settings. See `spec/yieldloan.md`, Settings value and
//// Fee.

use aiken/collection/list
use cardano/assets
use cardano/transaction.{InlineDatum, Input}
use contracts_library/settings/types.{SettingsDatum} as library
use yieldloan/guard.{require}
use yieldloan/types.{Asset, LoanTerms, ProtocolSettings}

/// Milliseconds in 365 days, the `Y` of the fee formula.
pub const year_ms = 31_536_000_000

/// The `current` value of the reference input that holds the Settings NFT.
///
/// Settings is authenticated by its NFT only: anyone can create a UTxO with a
/// Settings-shaped datum, but only the real one holds the token.
pub fn read(
  reference_inputs: List<Input>,
  settings_nft: Asset,
) -> ProtocolSettings {
  let holds_nft = fn(input: Input) {
    assets.quantity_of(
      input.output.value,
      settings_nft.policy_id,
      settings_nft.asset_name,
    ) == 1
  }
  when list.find(reference_inputs, holds_nft) is {
    Some(input) -> {
      expect InlineDatum(data) = input.output.datum
      expect datum: SettingsDatum = data
      expect settings: ProtocolSettings = datum.current
      settings
    }
    None -> fail @"settings: no reference input holds the Settings NFT"
  }
}

/// Settings for an action that opens something new (an offer or a loan):
/// authentic and not paused. Spec Invariant 7: only these actions read it.
pub fn read_open(
  reference_inputs: List<Input>,
  settings_nft: Asset,
) -> ProtocolSettings {
  let settings = read(reference_inputs, settings_nft)
  expect require(!settings.paused, @"settings: protocol is paused")
  settings
}

/// `ceil(P * (fee_fixed_ppm * Y + fee_per_year_ppm * T) / (1_000_000 * Y))`.
pub fn protocol_fee(settings: ProtocolSettings, terms: LoanTerms) -> Int {
  let numerator = terms.principal_amount * (
    settings.fee_fixed_ppm * year_ms + settings.fee_per_year_ppm * terms.duration_ms
  )
  ceil_div(numerator, 1_000_000 * year_ms)
}

/// Integer division rounding up. `/` floors, so negate twice.
fn ceil_div(numerator: Int, denominator: Int) -> Int {
  -(-numerator / denominator)
}

test ceil_div_rounds_up() {
  and {
    ceil_div(10, 5) == 2,
    ceil_div(11, 5) == 3,
    ceil_div(0, 5) == 0,
  }
}
