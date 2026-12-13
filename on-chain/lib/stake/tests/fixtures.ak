//// Stake script test fixtures: one valid transaction per kind of action
//// (Create, Take, vote change, pool change, Repay, Close, withdrawal),
//// which each test then breaks in exactly one way. Not used by the
//// validator.

use aiken/interval
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/certificate.{
  Certificate, DelegateBlockProduction, DelegateCredential,
  DelegateRepresentative, DelegateVote, RegisterCredential, UnregisterCredential,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/settings/types.{SettingsDatum} as library
use stake/script.{Params}
use yieldloan/ids.{borrower_name, lender_name, state_name}
use yieldloan/types.{
  Active, Asset, Certify, Ended, Fraction, LoanClock, LoanTerms, Offer, PayBack,
  PositionDatum, PositionId, Proceeds, ProtocolSettings, Withdraw,
}

// Identifiers. Every hash is 28 bytes, as on the ledger.

pub const loan_policy: PolicyId =
  #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0"

pub const position_id: PositionId =
  #"000102030405060708090a0b0c0d0e0f101112131415161718191a1b"

/// Another position under the same loan policy.
pub const other_id: PositionId =
  #"ffeeddccbbaa99887766554433221100ffeeddccbbaa998877665544"

/// The hash of this position's stake script (in the unit tests the ledger's
/// `account` is whatever the test says it is).
pub const own_hash: ByteArray =
  #"57575757575757575757575757575757575757575757575757575757"

pub const other_stake_hash: ByteArray =
  #"58585858585858585858585858585858585858585858585858585858"

pub const settings_nft =
  Asset {
    policy_id: #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
    asset_name: "settings",
  }

pub const principal =
  Asset {
    policy_id: #"c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
    asset_name: "tUSDC",
  }

pub const lender_key =
  #"1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e"

pub const borrower_key =
  #"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0"

pub const keeper_key =
  #"6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e"

pub const payee_key =
  #"9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a"

pub const treasury_key =
  #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e"

pub const pool = #"9009900990099009900990099009900990099009900990099009900a"

pub const reserve = 2_000_000

pub const collateral = 300_000_000

pub fn params() -> Params {
  Params {
    settings_policy: settings_nft.policy_id,
    settings_token_name: settings_nft.asset_name,
    loan_policy,
    position_id,
  }
}

pub fn own_account() -> address.Credential {
  Script(own_hash)
}

pub fn key_address(key: ByteArray) -> Address {
  address.from_verification_key(key)
}

pub fn treasury_address() -> Address {
  key_address(treasury_key)
}

pub fn payee_address() -> Address {
  key_address(payee_key)
}

/// The enterprise loan address (Offer).
pub fn offer_address() -> Address {
  address.from_script(loan_policy)
}

/// The base address staked to this position's stake script (Active, Ended).
pub fn staked_address() -> Address {
  Address {
    payment_credential: Script(loan_policy),
    stake_credential: Some(Inline(Script(own_hash))),
  }
}

// Data.

pub fn protocol_settings() -> ProtocolSettings {
  ProtocolSettings {
    version: 1,
    principal_asset: principal,
    min_principal: 1_000_000,
    min_duration_ms: 120_000,
    max_duration_ms: 21_900_000,
    fee_fixed_ppm: 0,
    fee_per_year_ppm: 0,
    repay_window_ms: 60_000,
    grace_ms: 60_000,
    max_validity_ms: 600_000,
    treasury_address: treasury_address(),
    paused: False,
    min_ratio_bps: 25_000,
    max_ratio_bps: 50_000,
    price_nft: Asset {
      policy_id: #"9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e",
      asset_name: "price",
    },
    max_price_age_ms: 900_000,
    min_price: Fraction { num: 10_000, den: 1 },
    max_price: Fraction { num: 100_000_000, den: 1 },
    notice_ms: 120_000,
    treasury_share_bps: 1_000,
  }
}

pub fn terms(
  rewards_to: Option<Address>,
  proceeds_to: Option<Address>,
) -> LoanTerms {
  LoanTerms {
    principal_asset: principal,
    principal_amount: 100_000_000,
    ratio_bps: 30_000,
    min_collateral_lovelace: 10_000_000,
    term_ms: 1_800_000,
    end: PayBack,
    rewards_to,
    proceeds_to,
  }
}

pub fn offer(cycle: Int) -> PositionDatum {
  Offer { terms: terms(None, None), cycle, expires_at: 1_000_000_000 }
}

pub fn active(cycle: Int) -> PositionDatum {
  active_with(terms(None, None), cycle)
}

pub fn active_with(t: LoanTerms, cycle: Int) -> PositionDatum {
  Active {
    terms: t,
    cycle,
    collateral_lovelace: collateral,
    opened_at: 500_000_000,
    due: Some(501_800_000),
    clock: LoanClock {
      repay_window_ms: 60_000,
      grace_ms: 60_000,
      notice_ms: 120_000,
    },
  }
}

pub fn ended(cycle: Int) -> PositionDatum {
  Ended { terms: terms(None, None), cycle, holds: Proceeds }
}

// Values, outputs and inputs.

pub fn token(name: AssetName, quantity: Int) -> Assets {
  assets.from_asset(loan_policy, name, quantity)
}

pub fn ref(n: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"abababababababababababababababababababababababababababababab0000",
    output_index: n,
  }
}

/// The position output holding the state token of `id`.
pub fn position_output_of(
  id: PositionId,
  datum: PositionDatum,
  at: Address,
) -> Output {
  Output {
    address: at,
    value: assets.from_lovelace(reserve + collateral)
      |> assets.add(loan_policy, state_name(id), 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

pub fn position_output(datum: PositionDatum) -> Output {
  let at = when datum is {
    Offer { .. } -> offer_address()
    _ -> staked_address()
  }
  position_output_of(position_id, datum, at)
}

pub fn position_input(datum: PositionDatum) -> Input {
  Input { output_reference: ref(0), output: position_output(datum) }
}

/// A wallet UTxO of `key` holding `quantity` of `name` under the loan policy.
pub fn wallet_input(key: ByteArray, name: AssetName, quantity: Int) -> Input {
  Input {
    output_reference: ref(1),
    output: Output {
      address: key_address(key),
      value: assets.from_lovelace(5_000_000)
        |> assets.add(loan_policy, name, quantity),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// A plain wallet UTxO holding only ADA.
pub fn ada_input(key: ByteArray) -> Input {
  Input {
    output_reference: ref(2),
    output: Output {
      address: key_address(key),
      value: assets.from_lovelace(50_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

pub fn lender_wallet() -> Input {
  wallet_input(lender_key, lender_name(position_id), 1)
}

pub fn borrower_wallet(cycle: Int) -> Input {
  wallet_input(borrower_key, borrower_name(position_id, cycle), 1)
}

/// The Settings reference input: the NFT, ADA and an inline SettingsDatum.
pub fn settings_input_of(nft: Asset, settings: ProtocolSettings) -> Input {
  Input {
    output_reference: ref(3),
    output: Output {
      address: address.from_script(nft.policy_id),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(nft.policy_id, nft.asset_name, 1),
      datum: InlineDatum(
        SettingsDatum { current: settings, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

pub fn settings_input() -> Input {
  settings_input_of(settings_nft, protocol_settings())
}

/// An output of `lovelace` to `at`, inline datum `tag`.
pub fn tagged(at: Address, lovelace: Int, tag: Data) -> Output {
  Output {
    address: at,
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

// Certificates.

pub fn register() -> Certificate {
  RegisterCredential { credential: own_account(), deposit: Never }
}

pub fn deregister() -> Certificate {
  UnregisterCredential { credential: own_account(), refund: Never }
}

pub fn to_pool() -> Certificate {
  DelegateCredential {
    credential: own_account(),
    delegate: DelegateBlockProduction { stake_pool: pool },
  }
}

pub fn vote(drep: DelegateRepresentative) -> Certificate {
  DelegateCredential {
    credential: own_account(),
    delegate: DelegateVote { delegate_representative: drep },
  }
}

pub fn drep() -> DelegateRepresentative {
  certificate.Registered(VerificationKey(borrower_key))
}

// One valid transaction per action.

/// Create: mints the state and lender tokens, outputs the Offer, registers
/// and delegates the stake script.
pub fn create_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [ada_input(lender_key)],
    outputs: [position_output(offer(0))],
    mint: token(state_name(position_id), 1)
      |> assets.merge(token(lender_name(position_id), 1)),
    certificates: [register(), to_pool()],
  }
}

/// Take of `cycle`: spends the Offer, mints the borrower token, outputs the
/// Active.
pub fn take_tx(cycle: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [position_input(offer(cycle)), ada_input(borrower_key)],
    outputs: [position_output(active(cycle))],
    mint: token(borrower_name(position_id, cycle), 1),
    validity_range: interval.between(499_000_000, 500_000_000),
  }
}

/// A later vote change: the Active position is a reference input and the
/// borrower token sits in a spent wallet input.
pub fn vote_change_tx(cycle: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [borrower_wallet(cycle)],
    reference_inputs: [position_input(active(cycle))],
  }
}

/// A pool change by the lender side.
pub fn pool_change_tx() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [lender_wallet()],
    certificates: [to_pool()],
  }
}

/// Repay of `cycle`: spends the Active, burns its borrower token, outputs
/// Ended.
pub fn repay_tx(cycle: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [position_input(active(cycle)), borrower_wallet(cycle)],
    outputs: [position_output(ended(cycle))],
    mint: token(borrower_name(position_id, cycle), -1),
  }
}

/// Close of a position in `datum`: spends it, burns the state and lender
/// tokens.
pub fn close_tx(datum: PositionDatum) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [position_input(datum), lender_wallet()],
    reference_inputs: [settings_input()],
    mint: token(state_name(position_id), -1)
      |> assets.merge(token(lender_name(position_id), -1)),
    certificates: [deregister()],
  }
}

/// A withdrawal of `amount` by the lender side (`rewards_to = None`): the
/// position and Settings are reference inputs, the treasury gets exactly the
/// on-chain minimum, tagged.
pub fn withdraw_tx(amount: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [lender_wallet()],
    reference_inputs: [position_input(active(0)), settings_input()],
    withdrawals: [Pair(own_account(), amount)],
    outputs: [
      tagged(
        treasury_address(),
        script.treasury_minimum(amount, 1_000),
        own_hash,
      ),
    ],
  }
}

/// A keeper's withdrawal of `amount` for a position with
/// `rewards_to = Some(payee)`: no lender token; the payee gets the rest,
/// tagged with the position id.
pub fn keeper_withdraw_tx(amount: Int) -> Transaction {
  let share = script.treasury_minimum(amount, 1_000)
  Transaction {
    ..transaction.placeholder,
    inputs: [ada_input(keeper_key)],
    reference_inputs: [
      position_input(active_with(terms(Some(payee_address()), None), 0)),
      settings_input(),
    ],
    withdrawals: [Pair(own_account(), amount)],
    outputs: [
      tagged(treasury_address(), share, own_hash),
      tagged(payee_address(), amount - share, position_id),
    ],
  }
}

// Calling the rules with the fixture parameters.

pub fn publish(certificate: Certificate, self: Transaction) -> Bool {
  script.publish(params(), Certify, certificate, self)
}

pub fn withdraw(self: Transaction) -> Bool {
  script.withdraw(params(), Withdraw, own_account(), self)
}
