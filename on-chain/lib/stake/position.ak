//// What the stake script reads from the transaction about its position:
//// which tokens are present, minted or burned, and the position datum.
//// See `spec/v1.md` 4.2 and `docs/v1/INTERFACES.md` sections 1.3 and 1.5.

use aiken/builtin
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use yieldloan/ids.{state_name}
use yieldloan/types.{
  Active, Asset, Ended, LoanClock, LoanTerms, Nothing, Offer, PositionId,
  Renewable,
}

/// Units of `name` under `policy` minted (positive) or burned (negative) by
/// the transaction.
pub fn minted(self: Transaction, policy: PolicyId, name: AssetName) -> Int {
  assets.quantity_of(self.mint, policy, name)
}

/// "The token is present": a spent input holds it, or the transaction mints
/// it (+1). A reference input does not count: whoever references a UTxO need
/// not own it.
pub fn is_present(self: Transaction, policy: PolicyId, name: AssetName) -> Bool {
  minted(self, policy, name) == 1 || list.any(
    self.inputs,
    fn(input: Input) {
      assets.quantity_of(input.output.value, policy, name) > 0
    },
  )
}

/// The output is the position: it sits at the loan script (any stake part)
/// and holds the position's state token. The state token is minted once and
/// the loan validator keeps it at the script, so this output is authentic.
fn is_position(output: Output, policy: PolicyId, state: AssetName) -> Bool {
  output.address.payment_credential == Script(policy) && assets.quantity_of(
    output.value,
    policy,
    state,
  ) == 1
}

/// A position datum read by field: its constructor index (`Offer` 0,
/// `Active` 1, `Ended` 2) and its fields.
///
/// The datum is not decoded in full on purpose. It is authentic (the state
/// token sits only at the loan script, which writes only well-formed
/// `PositionDatum`s, SM-G04), and the stake script travels inline in every
/// transaction that runs it, so a full decoder would cost size and budget
/// for no safety.
pub type RawDatum =
  Pair<Int, List<Data>>

/// The inline datum of a position output. Fails without one.
pub fn datum_of(output: Output) -> RawDatum {
  expect InlineDatum(raw) = output.datum
  builtin.un_constr_data(raw)
}

/// `Some(cycle)` when the datum is `Active`, else `None`. `cycle` is field 1
/// of every constructor.
pub fn active_cycle(datum: RawDatum) -> Option<Int> {
  if datum.1st == 1 {
    expect [_, cycle, ..] = datum.2nd
    Some(builtin.un_i_data(cycle))
  } else {
    None
  }
}

/// `terms.rewards_to` as raw address data: `Some(address)` or `None`.
/// `terms` is field 0 of every constructor, `rewards_to` field 6 of
/// `LoanTerms`; `Option` is `Some` 0 / `None` 1.
pub fn rewards_to(datum: RawDatum) -> Option<Data> {
  expect [terms, ..] = datum.2nd
  expect Some(raw) = list.at(builtin.unconstr_fields(terms), 6)
  let option = builtin.un_constr_data(raw)
  if option.1st == 0 {
    expect [address] = option.2nd
    Some(address)
  } else {
    None
  }
}

/// The cycle of the position as this transaction leaves it, when it is
/// `Active`: the output holding the state token (Take, GiveNotice,
/// SetPayouts), else the reference input holding it (a later vote change).
pub fn live_active_cycle(
  self: Transaction,
  policy: PolicyId,
  position_id: PositionId,
) -> Option<Int> {
  let state = state_name(position_id)
  when list.find(self.outputs, fn(o) { is_position(o, policy, state) }) is {
    Some(output) -> active_cycle(datum_of(output))
    None ->
      when
        list.find(
          self.reference_inputs,
          fn(i: Input) { is_position(i.output, policy, state) },
        )
      is {
        Some(input) -> active_cycle(datum_of(input.output))
        None -> None
      }
  }
}

fn spent(
  self: Transaction,
  policy: PolicyId,
  position_id: PositionId,
) -> Option<RawDatum> {
  let state = state_name(position_id)
  when
    list.find(
      self.inputs,
      fn(i: Input) { is_position(i.output, policy, state) },
    )
  is {
    Some(input) -> Some(datum_of(input.output))
    None -> None
  }
}

/// The cycle of the position this transaction spends, when it is `Active`.
pub fn spent_active_cycle(
  self: Transaction,
  policy: PolicyId,
  position_id: PositionId,
) -> Option<Int> {
  when spent(self, policy, position_id) is {
    Some(datum) -> active_cycle(datum)
    None -> None
  }
}

/// The datum of the position as a reward withdrawal may see it: read as a
/// reference input, or spent by Close (the state token burned in the same
/// transaction). A withdrawal next to any other spend of the position (Repay,
/// ClaimDefault, ...) is refused: those pay outputs tagged with the position
/// id, and one output must never count both as a payout and as the
/// `rewards_to` share (NP-13).
pub fn withdrawal_datum(
  self: Transaction,
  policy: PolicyId,
  position_id: PositionId,
) -> RawDatum {
  let state = state_name(position_id)
  when
    list.find(
      self.reference_inputs,
      fn(i: Input) { is_position(i.output, policy, state) },
    )
  is {
    Some(input) -> datum_of(input.output)
    None -> {
      expect Some(datum) = spent(self, policy, position_id)
      expect minted(self, policy, state) == -1
      datum
    }
  }
}

/// Lovelace paid to `address` (as data, compared byte for byte) by the
/// outputs whose inline datum is `tag` and which hold only ADA (SM-S11): as
/// with the loan's payouts, nobody can attach foreign tokens to the payee's
/// or the treasury's output (external review 2, item 3).
pub fn paid_to(outputs: List<Output>, address: Data, tag: Data) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output: Output, total) {
      let at: Data = output.address
      if and {
        at == address,
        output.datum == InlineDatum(tag),
        assets.without_lovelace(output.value) == assets.zero,
      } {
        total + assets.lovelace_of(output.value)
      } else {
        total
      }
    },
  )
}

test rewards_to_reads_field_6_of_the_terms() {
  let payee = address.from_verification_key(#"9a")
  let terms = LoanTerms {
    principal_asset: Asset { policy_id: #"c0", asset_name: "tUSDC" },
    principal_amount: 1,
    ratio_bps: 30_000,
    min_collateral_lovelace: 1,
    term_ms: 1,
    end: Renewable,
    rewards_to: Some(payee),
    proceeds_to: None,
  }
  let payee_data: Data = payee
  let active: Data = Active {
    terms,
    cycle: 7,
    collateral_lovelace: 1,
    opened_at: 1,
    due: None,
    clock: LoanClock { repay_window_ms: 1, grace_ms: 1, notice_ms: 1 },
  }
  let offer: Data = Offer {
    terms: LoanTerms { ..terms, rewards_to: None },
    cycle: 3,
    expires_at: 1,
  }
  let ended: Data = Ended { terms, cycle: 4, holds: Nothing }
  and {
    rewards_to(builtin.un_constr_data(active)) == Some(payee_data),
    rewards_to(builtin.un_constr_data(offer)) == None,
    active_cycle(builtin.un_constr_data(active)) == Some(7),
    active_cycle(builtin.un_constr_data(offer)) == None,
    active_cycle(builtin.un_constr_data(ended)) == None,
  }
}
