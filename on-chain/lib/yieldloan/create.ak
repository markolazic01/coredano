//// Create: a lender posts an offer (spec 4.1, UC1; checklist SM-C01 to
//// SM-C05). Checked by the mint handler with `Create { seed }`.

use aiken/collection/list
use cardano/address.{Address, Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, OutputReference, Transaction}
use yieldloan/certs
use yieldloan/guard.{is_payable, require}
use yieldloan/ids
use yieldloan/position
use yieldloan/settings
use yieldloan/types.{
  Asset, KeepLending, LoanTerms, Offer, PositionDatum, ProtocolSettings,
  StakeTemplate,
}

/// The least lovelace an Offer holds (SM-C06). The Offer's ADA is the reserve
/// every later output of the position keeps exactly (Repay, ClaimDefault,
/// SetPayouts), and the largest of them is an Ended output at the staked
/// address holding the principal, with both payout addresses set and every
/// integer of the datum at 9 CBOR bytes: 2,926,490 lovelace at the ledger's
/// 4,310 lovelace per byte (`spec/v1.md` 4.1, Create). So Repay can always
/// meet the ledger minimum.
pub const min_reserve = 3_000_000

/// The largest KeepLending `until` (SM-C06): 2^63 - 1, so the datum's size
/// stays inside what `min_reserve` covers.
pub const max_until = 9_223_372_036_854_775_807

/// Create a position from `seed`.
pub fn validate(
  settings_nft: Asset,
  template: StakeTemplate,
  seed: OutputReference,
  policy: PolicyId,
  tx: Transaction,
) -> Bool {
  // SM-C04: authentic Settings, not paused.
  let settings = settings.read_open(tx.reference_inputs, settings_nft)
  let id = ids.position_id(seed)
  // SM-C02: exactly one output at the loan payment credential.
  let output = position.single_output(tx.outputs, policy)
  let datum = when output.datum is {
    InlineDatum(data) -> {
      expect datum: PositionDatum = data
      datum
    }
    _ -> fail @"create: the Offer datum is inline"
  }
  when datum is {
    Offer { terms, cycle, .. } -> and {
        // SM-C01
        require(
          list.any(tx.inputs, fn(i) { i.output_reference == seed }),
          @"create: the seed is spent",
        ),
        require(
          position.mints_exactly(
            tx.mint,
            policy,
            [Pair(ids.state_name(id), 1), Pair(ids.lender_name(id), 1)],
          ),
          @"create: exact mint",
        ),
        // SM-C02
        require(cycle == 0, @"create: cycle 0"),
        require(
          output.address == ids.offer_address(policy),
          @"create: Offer address",
        ),
        require(
          assets.without_lovelace(output.value) == position.tokens(
            policy,
            id,
            terms.principal_asset,
            terms.principal_amount,
          ),
          @"create: Offer tokens",
        ),
        require(output.reference_script == None, @"create: no reference script"),
        // SM-C06
        require(
          assets.lovelace_of(output.value) >= min_reserve,
          @"create: min_reserve",
        ),
        // SM-C03
        valid_terms(terms, settings, policy),
        // SM-C05
        require(
          certs.registers(tx.certificates, ids.stake_hash(template, policy, id)),
          @"create: register",
        ),
      }
    _ -> fail @"create: the output is not an Offer"
  }
}

/// Terms a new offer may carry (SM-C03). Every loan of the position copies
/// them unchanged, so they are checked once, here.
pub fn valid_terms(
  terms: LoanTerms,
  settings: ProtocolSettings,
  policy: PolicyId,
) -> Bool {
  and {
    require(
      terms.principal_asset == settings.principal_asset,
      @"terms: the principal is the Settings asset",
    ),
    require(
      terms.principal_amount >= settings.min_principal && terms.principal_amount > 0,
      @"terms: principal at least min_principal",
    ),
    require(
      terms.ratio_bps >= settings.min_ratio_bps && terms.ratio_bps <= settings.max_ratio_bps,
      @"terms: ratio inside the Settings bounds",
    ),
    require(
      terms.min_collateral_lovelace > 0,
      @"terms: min_collateral_lovelace positive",
    ),
    require(
      terms.term_ms >= settings.min_duration_ms && terms.term_ms <= settings.max_duration_ms,
      @"terms: term inside the Settings bounds",
    ),
    require(
      when terms.end is {
        KeepLending { until } -> until <= max_until
        _ -> True
      },
      @"terms: until fits 63 bits",
    ),
    valid_payouts(terms, policy),
  }
}

/// Each `Some(a)` payout address is payable and not the loan script (SM-C03,
/// SM-P03): a payout to the script would be a second output there and could
/// never be spent.
pub fn valid_payouts(terms: LoanTerms, policy: PolicyId) -> Bool {
  and {
    require(valid_payee(terms.rewards_to, policy), @"terms: rewards_to"),
    require(valid_payee(terms.proceeds_to, policy), @"terms: proceeds_to"),
  }
}

fn valid_payee(payee: Option<Address>, policy: PolicyId) -> Bool {
  when payee is {
    None -> True
    Some(a) -> is_payable(a) && a.payment_credential != Script(policy)
  }
}
