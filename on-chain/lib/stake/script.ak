//// The rules of the per-position stake script (`spec/v1.md` 4.2,
//// `docs/v1/STATE_MACHINES.md` SM-S01 to SM-S10). `validators/stake.ak`
//// only forwards its parameters here, so the tests in `stake/tests/` run
//// the exact code the validator runs.
////
//// The script splits the powers of one stake credential between the two
//// sides of a loan, each held as a token:
////
//// | Power | Who |
//// |---|---|
//// | register | the lender token, minted in the same tx (Create) |
//// | pool delegation | the lender token present |
//// | vote delegation | the current borrower token present, or AlwaysAbstain while the borrower token is burned (Repay) |
//// | deregister | the lender token present and the state token burned (Close) |
//// | withdraw | the lender token (`rewards_to = None`) or anyone (`Some(a)`); always the treasury share |
////
//// Proven on the devnet as `vote_split_token` (branch `trial/vote-split`).

use aiken/builtin
use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{
  AlwaysAbstain, Certificate, DelegateBlockProduction, DelegateBoth,
  DelegateCredential, DelegateRepresentative, DelegateVote,
  RegisterAndDelegateCredential, RegisterCredential, UnregisterCredential,
}
use cardano/transaction.{Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use stake/position.{
  is_present, live_active_cycle, minted, paid_to, rewards_to, spent_active_cycle,
  withdrawal_datum,
}
use yieldloan/ids.{borrower_name, lender_name, state_name}
use yieldloan/types.{
  Asset, Certify, Fraction, PositionId, ProtocolSettings, StakeAction, Withdraw,
  bps,
}

/// Field index of `treasury_address` in `ProtocolSettings`.
const settings_treasury_field = 10

/// Field index of `treasury_share_bps` in `ProtocolSettings`.
const settings_share_field = 19

/// The parameters of one stake script instance, in blueprint order.
pub type Params {
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  loan_policy: PolicyId,
  position_id: PositionId,
}

/// `publish` handler: only `Certify`, and only the certificates of 4.2.
pub fn publish(
  params: Params,
  redeemer: StakeAction,
  certificate: Certificate,
  self: Transaction,
) -> Bool {
  when redeemer is {
    Certify ->
      certify(params.loan_policy, params.position_id, certificate, self)
    Withdraw -> fail @"stake: publish needs the Certify redeemer"
  }
}

/// `withdraw` handler: only `Withdraw`.
pub fn withdraw(
  params: Params,
  redeemer: StakeAction,
  account: Credential,
  self: Transaction,
) -> Bool {
  when redeemer is {
    Withdraw -> withdraw_rewards(params, account, self)
    Certify -> fail @"stake: withdraw needs the Withdraw redeemer"
  }
}

/// SM-S01 to SM-S05, SM-S09, SM-S10: who may publish which certificate.
pub fn certify(
  loan_policy: PolicyId,
  position_id: PositionId,
  certificate: Certificate,
  self: Transaction,
) -> Bool {
  let lender = lender_name(position_id)
  // SM-S01: registration happens once, in the Create that mints the lender
  // token. Only the lender's own position can mint it.
  let lender_minted = minted(self, loan_policy, lender) == 1
  // SM-S02: the lender side acts through its token.
  let lender_present = is_present(self, loan_policy, lender)
  when certificate is {
    RegisterCredential { .. } -> lender_minted?
    RegisterAndDelegateCredential { delegate, .. } ->
      when delegate is {
        DelegateBlockProduction { .. } -> lender_minted?
        // SM-S10: no borrower exists at Create, so a registration may never
        // carry a vote.
        _ -> fail @"SM-S10: a registration may not delegate the vote"
      }
    // SM-S09: deregistration only at Close, which burns the state token.
    UnregisterCredential { .. } -> {
      let state_burned = minted(self, loan_policy, state_name(position_id)) == -1
      and {
        lender_present?,
        state_burned?,
      }
    }
    DelegateCredential { delegate, .. } ->
      when delegate is {
        DelegateBlockProduction { .. } -> lender_present?
        DelegateVote { delegate_representative } ->
          may_vote(loan_policy, position_id, delegate_representative, self)
        // SM-S05: a combined certificate needs both sides.
        DelegateBoth { delegate_representative, .. } -> and {
            lender_present?,
            may_vote(loan_policy, position_id, delegate_representative, self),
          }
      }
    // SM-S10: pool, DRep and committee certificates.
    _ -> fail @"SM-S10: the stake script publishes only stake certificates"
  }
}

/// SM-S03, SM-S04: the vote belongs to the borrower side of the current loan.
fn may_vote(
  loan_policy: PolicyId,
  position_id: PositionId,
  drep: DelegateRepresentative,
  self: Transaction,
) -> Bool {
  let by_borrower = current_borrower_present(loan_policy, position_id, self)
  let abstain_at_repay = drep == AlwaysAbstain && borrower_burned(
    loan_policy,
    position_id,
    self,
  )
  or {
    by_borrower?,
    abstain_at_repay?,
  }
}

/// SM-S03: the position, as the transaction leaves it (Take: its output) or
/// reads it (later: a reference input), is Active, and the borrower token of
/// its cycle is present. An earlier cycle's token has another name.
fn current_borrower_present(
  loan_policy: PolicyId,
  position_id: PositionId,
  self: Transaction,
) -> Bool {
  when live_active_cycle(self, loan_policy, position_id) is {
    Some(cycle) ->
      is_present(self, loan_policy, borrower_name(position_id, cycle))
    _ -> False
  }
}

/// SM-S04: Repay. The spent position is Active and the transaction burns the
/// borrower token of its cycle.
fn borrower_burned(
  loan_policy: PolicyId,
  position_id: PositionId,
  self: Transaction,
) -> Bool {
  when spent_active_cycle(self, loan_policy, position_id) is {
    Some(cycle) ->
      minted(self, loan_policy, borrower_name(position_id, cycle)) == -1
    _ -> False
  }
}

/// The on-chain minimum treasury share of a withdrawal of `amount`:
/// `ceil(amount × share_bps / 10_000)`.
pub fn treasury_minimum(amount: Int, share_bps: Int) -> Int {
  ( amount * share_bps + bps - 1 ) / bps
}

/// SM-S06 to SM-S08: withdraw the whole balance (the ledger enforces
/// "whole"). The treasury gets at least its share, tagged with this stake
/// script's hash; with `rewards_to = None` the lender token must be present,
/// with `Some(a)` anyone may withdraw but `a` gets the rest, tagged with the
/// position id.
fn withdraw_rewards(
  params: Params,
  account: Credential,
  self: Transaction,
) -> Bool {
  let Params { settings_policy, settings_token_name, loan_policy, position_id }
    = params
  expect Script(own_hash) = account
  expect Some(amount) = pairs.get_first(self.withdrawals, account)
  // SM-S06: the position is read (reference input) or closed in this tx.
  let rewards_to = rewards_to(withdrawal_datum(self, loan_policy, position_id))
  // SM-S08: Settings is read only when there is something to share; a 0
  // withdrawal owes nothing (EC-08, EC-09). Both checks are explicit
  // conjuncts: a check bound by `let` and used in one branch only would be
  // compiled into that branch alone.
  let (treasury_share, treasury_paid) = if amount == 0 {
    (0, True)
  } else {
    let datum = get_settings_datum(self, settings_policy, settings_token_name)
    // `ProtocolSettings` read by field (authentic: found by the Settings
    // NFT, admitted by `validators/settings.ak`): 10 = `treasury_address`,
    // 19 = `treasury_share_bps`. Pinned by the test below.
    let fields = builtin.unconstr_fields(datum.current)
    expect Some(treasury) = list.at(fields, settings_treasury_field)
    expect Some(raw_bps) = list.at(fields, settings_share_field)
    let share = treasury_minimum(amount, builtin.un_i_data(raw_bps))
    (share, paid_to(self.outputs, treasury, own_hash) >= share)
  }
  let authorised = when rewards_to is {
    // SM-S06: the lender side withdraws; the rest goes anywhere.
    None -> is_present(self, loan_policy, lender_name(position_id))
    // SM-S07: anyone withdraws; the payee gets the rest, tagged.
    Some(payee) ->
      paid_to(self.outputs, payee, position_id) >= amount - treasury_share
  }
  and {
    treasury_paid?,
    authorised?,
  }
}

test treasury_minimum_rounds_up() {
  and {
    treasury_minimum(0, 1_000) == 0,
    treasury_minimum(1, 1_000) == 1,
    treasury_minimum(10, 1_000) == 1,
    treasury_minimum(11, 1_000) == 2,
    treasury_minimum(1_234_567, 1_000) == 123_457,
    treasury_minimum(1_234_567, 0) == 0,
    treasury_minimum(1_234_567, 10_000) == 1_234_567,
  }
}

// The field indexes match the frozen `ProtocolSettings` and `LoanTerms`.
test settings_and_terms_field_indexes_match_the_types() {
  let s = fixtures_settings()
  let data: Data = s
  let fields = builtin.unconstr_fields(data)
  let treasury: Data = s.treasury_address
  let share: Data = s.treasury_share_bps
  and {
    list.at(fields, settings_treasury_field) == Some(treasury),
    list.at(fields, settings_share_field) == Some(share),
  }
}

fn fixtures_settings() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: Asset { policy_id: #"c0", asset_name: "tUSDC" },
    min_principal: 1,
    min_duration_ms: 2,
    max_duration_ms: 3,
    fee_fixed_ppm: 4,
    fee_per_year_ppm: 5,
    repay_window_ms: 6,
    grace_ms: 7,
    max_validity_ms: 8,
    treasury_address: address.from_verification_key(#"7e"),
    paused: False,
    min_ratio_bps: 12,
    max_ratio_bps: 13,
    price_nft: Asset { policy_id: #"9e", asset_name: "price" },
    max_price_age_ms: 15,
    min_price: Fraction { num: 16, den: 1 },
    max_price: Fraction { num: 17, den: 1 },
    notice_ms: 18,
    treasury_share_bps: 1_919,
  }
}
