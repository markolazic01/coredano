//// Test fixtures: one valid transaction per action of spec 4.1, which each
//// test then breaks in exactly one way. Not used by the validator.
////
//// Numbers (devnet values of docs/v1/INTERFACES.md section 6):
//// - principal 100 tUSDC (100_000_000 units), ratio 300%, price 0.5 tUSDC per
////   ADA, so collateral = 100 * 3 / 0.5 = 600 ADA;
//// - Take range [1_000_000_000, 1_000_120_000), so the loan opens at
////   1_000_120_000 and with a 30-minute term is due at 1_001_920_000;
//// - repay window 1 min, grace 1 min, notice 2 min.

use aiken/interval.{Finite, Interval, IntervalBound}
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/certificate.{
  AlwaysAbstain, Certificate, DelegateBlockProduction, DelegateCredential,
  DelegateVote, RegisterCredential, UnregisterCredential,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  ValidityRange,
}
use contracts_library/settings/types.{SettingsDatum} as library
use yieldloan/handlers
use yieldloan/ids
use yieldloan/payout
use yieldloan/types.{
  Active, Asset, ByPosition, Create, EndOfTerm, Ended, Fraction, Holding,
  LoanClock, LoanTerms, Offer, PayBack, PositionDatum, PositionId, PriceRecord,
  ProtocolSettings, Renewable, SpendAction, StakeTemplate,
}

// ## Identifiers (every hash is 28 bytes, as on the ledger)

pub const policy: PolicyId =
  #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0"

pub const settings_nft =
  Asset {
    policy_id: #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
    asset_name: "settings",
  }

pub const price_nft =
  Asset {
    policy_id: #"9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c",
    asset_name: "price",
  }

pub const principal =
  Asset {
    policy_id: #"c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
    asset_name: "tUSDC",
  }

pub const foreign =
  Asset {
    policy_id: #"f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0",
    asset_name: "junk",
  }

/// Any bytes work for the template; the real one comes from the blueprint
/// (vector test in `general.ak`).
pub const template =
  StakeTemplate { prefix: #"03aaaa", middle: #"bbbb", suffix: #"cccc" }

pub const lender_key =
  #"1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e"

pub const borrower_key =
  #"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0"

pub const third_key =
  #"3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d"

pub const treasury_key =
  #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e"

pub const payee_key =
  #"9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a"

pub const pool_id = #"9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f"

pub const drep_key = #"d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4"

pub const seed =
  OutputReference {
    transaction_id: #"5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed",
    output_index: 0,
  }

/// The position UTxO every spend test spends.
pub const position_ref =
  OutputReference {
    transaction_id: #"0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe0ffe",
    output_index: 0,
  }

pub const wallet_tx =
  #"0a110a110a110a110a110a110a110a110a110a110a110a110a110a110a110a11"

pub fn id() -> PositionId {
  ids.position_id(seed)
}

pub fn stake() -> ByteArray {
  ids.stake_hash(template, policy, id())
}

pub fn state_name() -> AssetName {
  ids.state_name(id())
}

pub fn lender_name() -> AssetName {
  ids.lender_name(id())
}

pub fn borrower_name(cycle: Int) -> AssetName {
  ids.borrower_name(id(), cycle)
}

// ## Amounts and times

pub const reserve = 3_000_000

pub const principal_amount = 100_000_000

pub const ratio_bps = 30_000

pub const min_collateral = 2_000_000

/// 0.5 tUSDC per ADA.
pub const price_num = 500_000

pub const price_den = 1

/// 100 tUSDC * 300% / 0.5 tUSDC per ADA = 600 ADA.
pub const collateral = 600_000_000

pub const term_ms = 1_800_000

pub const expires_at = 2_000_000_000

pub const until = 1_900_000_000

pub const take_lower = 1_000_000_000

pub const take_upper = 1_000_120_000

pub const as_of = 999_940_000

pub const window_ms = 60_000

pub const grace_ms = 60_000

pub const notice_ms = 120_000

/// `take_upper + term_ms`.
pub const due = 1_001_920_000

/// `due - window_ms`: repayment opens.
pub const repay_from = 1_001_860_000

/// `due + grace_ms`: repayment closes and claiming opens.
pub const claim_from = 1_001_980_000

// ## Addresses

pub fn key_address(key: ByteArray) -> Address {
  address.from_verification_key(key)
}

pub fn offer_address() -> Address {
  address.from_script(policy)
}

pub fn loan_address() -> Address {
  Address {
    payment_credential: Script(policy),
    stake_credential: Some(Inline(Script(stake()))),
  }
}

pub fn treasury_address() -> Address {
  key_address(treasury_key)
}

pub fn payee() -> Address {
  key_address(payee_key)
}

// ## Settings and price

pub fn protocol_settings() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: principal,
    min_principal: 1_000_000,
    min_duration_ms: 120_000,
    max_duration_ms: 21_900_000,
    fee_fixed_ppm: 0,
    fee_per_year_ppm: 0,
    repay_window_ms: window_ms,
    grace_ms,
    max_validity_ms: 600_000,
    treasury_address: treasury_address(),
    paused: False,
    min_ratio_bps: 25_000,
    max_ratio_bps: 50_000,
    price_nft,
    max_price_age_ms: 900_000,
    min_price: Fraction { num: 10_000, den: 1 },
    max_price: Fraction { num: 100_000_000, den: 1 },
    notice_ms,
    treasury_share_bps: 1_000,
  }
}

pub fn clock() -> LoanClock {
  LoanClock { repay_window_ms: window_ms, grace_ms, notice_ms }
}

pub fn price() -> PriceRecord {
  PriceRecord { num: price_num, den: price_den, as_of }
}

/// A ContractsLibrary Settings UTxO holding `nft` with `current` = `value`.
pub fn library_input(value: Data, nft: Asset, index: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"5e775e775e775e775e775e775e775e775e775e775e775e775e775e775e775e77",
      output_index: index,
    },
    output: Output {
      address: address.from_script(nft.policy_id),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(nft.policy_id, nft.asset_name, 1),
      datum: InlineDatum(
        SettingsDatum { current: value, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

pub fn settings_input_with(s: ProtocolSettings, nft: Asset) -> Input {
  library_input(s, nft, 0)
}

pub fn settings_input(s: ProtocolSettings) -> Input {
  settings_input_with(s, settings_nft)
}

pub fn price_input_with(record: PriceRecord, nft: Asset) -> Input {
  library_input(record, nft, 1)
}

pub fn price_input(record: PriceRecord) -> Input {
  price_input_with(record, price_nft)
}

// ## Terms and datums

pub fn terms_with(end: EndOfTerm) -> LoanTerms {
  LoanTerms {
    principal_asset: principal,
    principal_amount,
    ratio_bps,
    min_collateral_lovelace: min_collateral,
    term_ms,
    end,
    rewards_to: None,
    proceeds_to: None,
  }
}

pub fn terms() -> LoanTerms {
  terms_with(PayBack)
}

pub fn offer_datum(t: LoanTerms, cycle: Int) -> PositionDatum {
  Offer { terms: t, cycle, expires_at }
}

/// The Active datum a Take with the fixture range produces.
pub fn active_datum(t: LoanTerms, cycle: Int) -> PositionDatum {
  Active {
    terms: t,
    cycle,
    collateral_lovelace: collateral,
    opened_at: take_upper,
    due: if t.end == Renewable {
      None
    } else {
      Some(due)
    },
    clock: clock(),
  }
}

/// A Renewable Active with its due date already set.
pub fn noticed_datum(due_at: Int) -> PositionDatum {
  Active {
    terms: terms_with(Renewable),
    cycle: 0,
    collateral_lovelace: collateral,
    opened_at: take_upper,
    due: Some(due_at),
    clock: clock(),
  }
}

pub fn ended_datum(t: LoanTerms, cycle: Int, holds: Holding) -> PositionDatum {
  Ended { terms: t, cycle, holds }
}

// ## Values

pub fn state() -> Assets {
  assets.from_asset(policy, state_name(), 1)
}

pub fn with_principal(value: Assets, amount: Int) -> Assets {
  assets.add(value, principal.policy_id, principal.asset_name, amount)
}

pub fn offer_value() -> Assets {
  assets.from_lovelace(reserve)
    |> assets.merge(state())
    |> with_principal(principal_amount)
}

pub fn active_value() -> Assets {
  assets.from_lovelace(collateral + reserve) |> assets.merge(state())
}

pub fn proceeds_value() -> Assets {
  assets.from_lovelace(reserve)
    |> assets.merge(state())
    |> with_principal(principal_amount)
}

pub fn reserve_value() -> Assets {
  assets.from_lovelace(reserve) |> assets.merge(state())
}

// ## Outputs and inputs

pub fn output(address: Address, value: Assets, datum: PositionDatum) -> Output {
  Output { address, value, datum: InlineDatum(datum), reference_script: None }
}

pub fn pay(address: Address, value: Assets) -> Output {
  Output { address, value, datum: NoDatum, reference_script: None }
}

pub fn tagged(address: Address, value: Assets) -> Output {
  Output { address, value, datum: payout.tag(id()), reference_script: None }
}

pub fn position_input(o: Output) -> Input {
  Input { output_reference: position_ref, output: o }
}

pub fn offer_input(t: LoanTerms, cycle: Int) -> Input {
  position_input(output(offer_address(), offer_value(), offer_datum(t, cycle)))
}

pub fn active_input(t: LoanTerms, cycle: Int) -> Input {
  position_input(output(loan_address(), active_value(), active_datum(t, cycle)))
}

pub fn wallet_input(index: Int, key: ByteArray, value: Assets) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: wallet_tx,
      output_index: index,
    },
    output: pay(key_address(key), value),
  }
}

/// The lender side's wallet, holding the lender token.
pub fn lender_wallet() -> Input {
  wallet_input(
    1,
    lender_key,
    assets.from_lovelace(5_000_000)
      |> assets.add(policy, lender_name(), 1),
  )
}

/// The borrower side's wallet, holding the borrower token of `cycle` and the
/// principal to repay.
pub fn borrower_wallet(cycle: Int) -> Input {
  wallet_input(
    2,
    borrower_key,
    assets.from_lovelace(5_000_000)
      |> assets.add(policy, borrower_name(cycle), 1)
      |> with_principal(principal_amount),
  )
}

pub fn range(lower: Int, upper: Int) -> ValidityRange {
  Interval {
    lower_bound: IntervalBound { bound_type: Finite(lower), is_inclusive: True },
    upper_bound: IntervalBound {
      bound_type: Finite(upper),
      is_inclusive: False,
    },
  }
}

// ## Certificates

pub fn register(hash: ByteArray) -> Certificate {
  RegisterCredential { credential: Script(hash), deposit: Never }
}

pub fn deregister(hash: ByteArray) -> Certificate {
  UnregisterCredential { credential: Script(hash), refund: Never }
}

pub fn delegate_pool(hash: ByteArray) -> Certificate {
  DelegateCredential {
    credential: Script(hash),
    delegate: DelegateBlockProduction { stake_pool: pool_id },
  }
}

pub fn abstain(hash: ByteArray) -> Certificate {
  DelegateCredential {
    credential: Script(hash),
    delegate: DelegateVote { delegate_representative: AlwaysAbstain },
  }
}

pub fn vote_drep(hash: ByteArray) -> Certificate {
  DelegateCredential {
    credential: Script(hash),
    delegate: DelegateVote {
      delegate_representative: certificate.Registered(VerificationKey(drep_key)),
    },
  }
}

// ## One valid transaction per action

/// Create (UC1): the lender spends `seed`, mints the state and lender tokens,
/// posts the Offer and registers + delegates the stake script.
pub fn create_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      wallet_input(
        0,
        lender_key,
        assets.from_lovelace(20_000_000) |> with_principal(principal_amount),
      ),
      Input {
        output_reference: seed,
        output: pay(key_address(lender_key), assets.from_lovelace(5_000_000)),
      },
    ],
    reference_inputs: [settings_input(protocol_settings())],
    outputs: [
      output(offer_address(), offer_value(), offer_datum(terms(), 0)),
      pay(
        key_address(lender_key),
        assets.from_lovelace(2_000_000) |> assets.add(policy, lender_name(), 1),
      ),
    ],
    mint: assets.from_asset(policy, state_name(), 1)
      |> assets.add(policy, lender_name(), 1),
    certificates: [register(stake()), delegate_pool(stake())],
  }
}

/// Create with the Offer output carrying `datum` and `value` instead.
pub fn create_tx_with(datum: PositionDatum, value: Assets) -> Transaction {
  let tx = create_tx()
  expect [_, lender_out] = tx.outputs
  Transaction {
    ..tx,
    outputs: [output(offer_address(), value, datum), lender_out],
  }
}

/// Take (UC2): spends the Offer of `t`, mints the borrower token of cycle 0,
/// outputs the Active staked to the position's stake script, the principal
/// and the borrower token to the borrower.
pub fn take_tx_for(t: LoanTerms, cycle: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      offer_input(t, cycle),
      wallet_input(2, borrower_key, assets.from_lovelace(700_000_000)),
    ],
    reference_inputs: [
      settings_input(protocol_settings()),
      price_input(price()),
    ],
    outputs: [
      output(loan_address(), active_value(), active_datum(t, cycle)),
      pay(
        key_address(borrower_key),
        assets.from_lovelace(2_000_000)
          |> with_principal(principal_amount)
          |> assets.add(policy, borrower_name(cycle), 1),
      ),
    ],
    mint: assets.from_asset(policy, borrower_name(cycle), 1),
    validity_range: range(take_lower, take_upper),
  }
}

pub fn take_tx() -> Transaction {
  take_tx_for(terms(), 0)
}

/// Take with the position output replaced.
pub fn take_tx_out(o: Output) -> Transaction {
  let tx = take_tx()
  expect [_, borrower_out] = tx.outputs
  Transaction { ..tx, outputs: [o, borrower_out] }
}

/// Repay (UC4), PayBack and `proceeds_to = None`: burns the borrower token,
/// leaves `Ended { Proceeds }` holding the principal, sends the collateral
/// to the borrower and resets the vote.
pub fn repay_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [active_input(terms(), 0), borrower_wallet(0)],
    outputs: [
      output(
        loan_address(),
        proceeds_value(),
        ended_datum(terms(), 0, types.Proceeds),
      ),
      pay(key_address(borrower_key), assets.from_lovelace(collateral)),
    ],
    mint: assets.from_asset(policy, borrower_name(0), -1),
    certificates: [abstain(stake())],
    validity_range: range(repay_from, repay_from + 30_000),
  }
}

/// Repay of a position with terms `t`, the outputs replaced.
pub fn repay_tx_for(t: LoanTerms, outputs: List<Output>) -> Transaction {
  Transaction {
    ..repay_tx(),
    inputs: [active_input(t, 0), borrower_wallet(0)],
    outputs,
  }
}

/// ClaimDefault (UC7), `proceeds_to = None`: the lender token holder keeps
/// the collateral at the position, `Ended { Collateral }`.
pub fn claim_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [active_input(terms(), 0), lender_wallet()],
    outputs: [
      output(
        loan_address(),
        active_value(),
        ended_datum(terms(), 0, types.Collateral),
      ),
      pay(
        key_address(lender_key),
        assets.from_lovelace(2_000_000) |> assets.add(policy, lender_name(), 1),
      ),
    ],
    validity_range: range(claim_from, claim_from + 30_000),
  }
}

/// GiveNotice (UC6) by the lender on a Renewable loan, upper bound `upper`;
/// the output carries `due = Some(due_at)`.
pub fn notice_tx(upper: Int, due_at: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [active_input(terms_with(Renewable), 0), lender_wallet()],
    outputs: [output(loan_address(), active_value(), noticed_datum(due_at))],
    validity_range: range(upper - 30_000, upper),
  }
}

/// SetPayouts (UC3) by the lender: `before` at `address` with `value` becomes
/// `after`.
pub fn payouts_tx(
  address: Address,
  value: Assets,
  before: PositionDatum,
  after: PositionDatum,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [position_input(output(address, value, before)), lender_wallet()],
    outputs: [output(address, value, after)],
  }
}

/// Close (UC8) of the Offer: burns the state and lender tokens, sends
/// everything to the lender and deregisters the stake script.
pub fn close_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [offer_input(terms(), 0), lender_wallet()],
    outputs: [
      pay(
        key_address(lender_key),
        assets.from_lovelace(reserve + 5_000_000)
          |> with_principal(principal_amount),
      ),
    ],
    mint: assets.from_asset(policy, state_name(), -1)
      |> assets.add(policy, lender_name(), -1),
    certificates: [deregister(stake())],
  }
}

/// Close of a position in `datum` at `address` holding `value`.
pub fn close_tx_from(
  address: Address,
  value: Assets,
  datum: PositionDatum,
) -> Transaction {
  Transaction {
    ..close_tx(),
    inputs: [position_input(output(address, value, datum)), lender_wallet()],
  }
}

// ## Calling the handlers

pub fn spend(
  datum: PositionDatum,
  redeemer: SpendAction,
  tx: Transaction,
) -> Bool {
  handlers.spend(
    settings_nft,
    template,
    Some(datum),
    redeemer,
    position_ref,
    tx,
  )
}

pub fn mint_create(tx: Transaction) -> Bool {
  handlers.mint(settings_nft, template, Create { seed }, policy, tx)
}

pub fn mint_by_position(tx: Transaction) -> Bool {
  handlers.mint(settings_nft, template, ByPosition, policy, tx)
}

/// The spend handler called with no datum (SM-G04).
pub fn spend_without_datum(redeemer: SpendAction, tx: Transaction) -> Bool {
  handlers.spend(settings_nft, template, None, redeemer, position_ref, tx)
}
