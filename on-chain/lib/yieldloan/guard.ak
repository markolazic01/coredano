//// Checks shared by every handler.

use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}

/// `True` when `condition` holds. Otherwise the transaction fails with `rule`,
/// so a rejected transaction names the rule it broke.
pub fn require(condition: Bool, rule: String) -> Bool {
  if condition {
    True
  } else {
    fail rule
  }
}

/// A key or script hash is 28 bytes. The ledger refuses an output to an
/// address built from any other length, so a datum must never hold one.
pub fn is_credential(credential: Credential) -> Bool {
  when credential is {
    VerificationKey(hash) -> bytearray.length(hash) == 28
    Script(hash) -> bytearray.length(hash) == 28
  }
}

/// An address an output can actually be sent to. Pointer stake parts are
/// refused because the ledger may reject them, which would freeze the payout.
pub fn is_payable(address: Address) -> Bool {
  is_credential(address.payment_credential) && when
    address.stake_credential
  is {
    None -> True
    Some(Inline(stake)) -> is_credential(stake)
    Some(_) -> False
  }
}

test require_passes_when_the_condition_holds() {
  require(True, @"rule")
}

test require_fails_when_the_condition_is_false() fail {
  require(False, @"rule")
}

test is_payable_accepts_key_and_script_parts() {
  is_payable(
    Address {
      payment_credential: VerificationKey(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      stake_credential: Some(
        Inline(
          Script(#"00000000000000000000000000000000000000000000000000000002"),
        ),
      ),
    },
  )
}

test is_payable_rejects_a_short_stake_hash() {
  !is_payable(
    Address {
      payment_credential: VerificationKey(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      stake_credential: Some(Inline(VerificationKey(#"0102"))),
    },
  )
}

test is_payable_rejects_a_pointer() {
  !is_payable(
    Address {
      payment_credential: VerificationKey(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      stake_credential: Some(
        address.Pointer {
          slot_number: 1,
          transaction_index: 0,
          certificate_index: 0,
        },
      ),
    },
  )
}

test is_payable_rejects_a_short_payment_hash() {
  !is_payable(
    Address { payment_credential: Script(#"01"), stake_credential: None },
  )
}
