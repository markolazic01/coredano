//// Offer handlers: create (mint), cancel and accept (spend). See
//// `spec/yieldloan.md`, Transactions 1 to 3.

use aiken/collection/list
use cardano/address.{Address, Inline, Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/authorization
use yieldloan/guard.{is_credential, is_payable, require}
use yieldloan/position.{Position}
use yieldloan/settings
use yieldloan/time
use yieldloan/types.{
  Active, Asset, LoanTerms, Offer, PositionDatum, ProtocolSettings,
}

/// Create offer, checked by the mint handler with `MintPosition { seed }`.
pub fn create(
  settings_nft: Asset,
  seed: OutputReference,
  policy: PolicyId,
  tx: Transaction,
) -> Bool {
  let settings = settings.read_open(tx.reference_inputs, settings_nft)
  let name = position.position_name(seed)
  let output = when position.outputs_at_script(tx.outputs, policy) is {
    [output] -> output
    _ -> fail @"create offer: exactly one output at the script"
  }
  expect InlineDatum(data) = output.datum
  expect datum: PositionDatum = data
  when datum is {
    Offer { terms, .. } -> and {
        require(
          list.any(tx.inputs, fn(i) { i.output_reference == seed }),
          @"create offer: the seed is spent",
        ),
        require(
          assets.tokens(tx.mint, policy) == assets.tokens(
            assets.from_asset(policy, name, 1),
            policy,
          ),
          @"create offer: mints exactly one NFT named after the seed",
        ),
        require(
          assets.without_lovelace(output.value) == (
            assets.from_asset(policy, name, 1)
              |> assets.add(
                  terms.principal_asset.policy_id,
                  terms.principal_asset.asset_name,
                  terms.principal_amount,
                )
          ),
          @"create offer: the output holds the NFT, the principal and ADA only",
        ),
        require(
          output.reference_script == None,
          @"create offer: no reference script",
        ),
        valid_terms(terms, settings, policy),
      }
    _ -> fail @"create offer: the datum is not an Offer"
  }
}

/// Terms a new offer may carry. Accept copies them unchanged, so they are
/// checked once, here.
fn valid_terms(
  terms: LoanTerms,
  settings: ProtocolSettings,
  policy: PolicyId,
) -> Bool {
  and {
    require(
      terms.principal_asset == settings.principal_asset,
      @"create offer: the principal is the Settings asset",
    ),
    require(
      terms.principal_amount >= settings.min_principal && terms.principal_amount > 0,
      @"create offer: principal at least min_principal",
    ),
    require(
      terms.repay_amount >= terms.principal_amount,
      @"create offer: repay_amount at least principal_amount",
    ),
    require(
      terms.collateral_lovelace > 0,
      @"create offer: collateral is positive",
    ),
    require(
      terms.duration_ms >= settings.min_duration_ms && terms.duration_ms <= settings.max_duration_ms,
      @"create offer: duration inside the Settings bounds",
    ),
    require(
      is_payable(terms.lender_address) && terms.lender_address.payment_credential != Script(
        policy,
      ),
      @"create offer: lender_address is payable and not the script",
    ),
    require(
      is_credential(terms.lender_stake),
      @"create offer: lender_stake is a 28-byte credential",
    ),
  }
}

/// Cancel offer: the lender authorises it and the NFT is burned.
pub fn cancel(datum: PositionDatum, position: Position, tx: Transaction) -> Bool {
  when datum is {
    Offer { terms, .. } -> and {
        require(
          authorization.is_authorized(
            terms.lender_address.payment_credential,
            tx.extra_signatories,
            tx.withdrawals,
          ),
          @"cancel offer: the lender authorises",
        ),
        require(
          position.is_only_script_input(tx.inputs, position.policy),
          @"cancel offer: the only script input",
        ),
        require(
          position.burns_only(tx.mint, position),
          @"cancel offer: the NFT is burned",
        ),
      }
    _ -> fail @"cancel offer: the position is not an Offer"
  }
}

/// Accept offer: the offer becomes an active loan holding the collateral at
/// the lender's stake credential.
pub fn accept(
  settings_nft: Asset,
  datum: PositionDatum,
  max_fee: Int,
  position: Position,
  tx: Transaction,
) -> Bool {
  when datum is {
    Offer { terms, expires_at } -> {
      let settings = settings.read_open(tx.reference_inputs, settings_nft)
      let opened_at = when accept_window(tx, settings, expires_at) is {
        Some(upper) -> upper
        None ->
          fail @"accept offer: the validity range is finite, narrow and before expires_at"
      }
      let output = when
        position.outputs_at_script(tx.outputs, position.policy)
      is {
        [output] -> output
        _ -> fail @"accept offer: exactly one output at the script"
      }
      let fee = settings.protocol_fee(settings, terms)
      and {
        require(
          position.is_only_script_input(tx.inputs, position.policy),
          @"accept offer: the only script input",
        ),
        require(
          position.mints_nothing(tx.mint, position.policy),
          @"accept offer: nothing minted under the policy",
        ),
        loan_output(output, terms, position, opened_at, settings),
        require(fee <= max_fee, @"accept offer: fee at most max_fee"),
        require(
          fee == 0 || pays_fee(tx.outputs, settings, terms, fee),
          @"accept offer: the fee is paid to the treasury",
        ),
      }
    }
    _ -> fail @"accept offer: the position is not an Offer"
  }
}

/// The validity range is finite, no wider than `max_validity_ms`, and ends at
/// or before `expires_at`. Returns `opened_at`, the upper bound.
fn accept_window(
  tx: Transaction,
  settings: ProtocolSettings,
  expires_at: Int,
) -> Option<Int> {
  when (time.lower(tx.validity_range), time.upper(tx.validity_range)) is {
    (Some(lower), Some(upper)) ->
      if upper - lower <= settings.max_validity_ms && upper <= expires_at {
        Some(upper)
      } else {
        None
      }
    _ -> None
  }
}

/// The active loan output: its full address pins the lender's stake
/// credential (the heart of the protocol), its value is exactly the NFT plus
/// collateral and reserve, and its datum copies the terms unchanged.
fn loan_output(
  output: Output,
  terms: LoanTerms,
  position: Position,
  opened_at: Int,
  settings: ProtocolSettings,
) -> Bool {
  expect InlineDatum(data) = output.datum
  expect datum: PositionDatum = data
  when datum is {
    Active { borrower_address, .. } -> {
      let (repay_from, default_from) = time.loan_window(
        opened_at,
        terms,
        settings,
      )
      and {
        require(
          time.is_ordered(opened_at, repay_from, default_from),
          @"accept offer: opened_at < repay_from < default_from",
        ),
        require(
          output.address == Address {
            payment_credential: Script(position.policy),
            stake_credential: Some(Inline(terms.lender_stake)),
          },
          @"accept offer: the collateral carries the lender's stake credential",
        ),
        require(
          output.value == (
            assets.from_lovelace(terms.collateral_lovelace + position.lovelace)
              |> assets.add(position.policy, position.name, 1)
          ),
          @"accept offer: the output holds the NFT, collateral and reserve only",
        ),
        require(
          datum == Active {
            terms,
            borrower_address,
            reserve_lovelace: position.lovelace,
            repay_from,
            default_from,
          },
          @"accept offer: the Active datum copies the terms and the times",
        ),
        require(
          is_payable(borrower_address) && borrower_address.payment_credential != Script(
            position.policy,
          ),
          @"accept offer: borrower_address is payable and not the script",
        ),
        require(
          output.reference_script == None,
          @"accept offer: no reference script",
        ),
      }
    }
    _ -> fail @"accept offer: the output datum is not Active"
  }
}

/// The fee is paid in the loan's own principal asset, which stays right even
/// if Settings later names another asset.
fn pays_fee(
  outputs: List<Output>,
  settings: ProtocolSettings,
  terms: LoanTerms,
  fee: Int,
) -> Bool {
  list.any(
    outputs,
    fn(o) {
      o.address == settings.treasury_address && assets.quantity_of(
        o.value,
        terms.principal_asset.policy_id,
        terms.principal_asset.asset_name,
      ) >= fee
    },
  )
}
