//// oc/admin: SM-PR03, the M-of-N admin behind a zero-withdrawal credential.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Script}
use cardano/certificate.{
  DelegateBlockProduction, DelegateCredential, RegisterCredential,
  UnregisterCredential,
}
use cardano/transaction.{Transaction}
use price/admin.{accepts, approves}

const a = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const b = #"b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2"

const c = #"c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3"

const outsider = #"0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"

const own = #"ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01ad01"

fn signed_by(keys: List<VerificationKeyHash>) -> Transaction {
  Transaction { ..transaction.placeholder, extra_signatories: keys }
}

// Withdraw: members_signed.

test sm_pr03_one_of_one_signed_passes() {
  approves([a], 1, signed_by([a]))
}

test sm_pr03_one_of_one_unsigned_fails() {
  !approves([a], 1, signed_by([]))
}

test sm_pr03_two_of_three_with_two_members_passes() {
  and {
    approves([a, b, c], 2, signed_by([a, b])),
    approves([a, b, c], 2, signed_by([c, a])),
    approves([a, b, c], 2, signed_by([a, b, c])),
  }
}

test sm_pr03_two_of_three_with_threshold_minus_one_fails() {
  !approves([a, b, c], 2, signed_by([b]))
}

test sm_pr03_a_non_member_does_not_count() {
  !approves([a, b, c], 2, signed_by([a, outsider]))
}

test sm_pr03_a_member_signing_twice_counts_once() {
  !approves([a, b, c], 2, signed_by([a, a]))
}

test sm_pr03_a_duplicated_member_counts_once() {
  !approves([a, a, b], 3, signed_by([a, b]))
}

test sm_pr03_a_threshold_of_zero_never_passes() {
  !approves([a], 0, signed_by([a]))
}

test sm_pr03_a_threshold_above_the_member_count_never_passes() {
  !approves([a, b], 3, signed_by([a, b, outsider]))
}

// Publish: the registration only.

test sm_pr03_registration_is_accepted() {
  accepts(RegisterCredential { credential: Script(own), deposit: Never })
}

test sm_pr03_deregistration_is_refused() {
  !accepts(UnregisterCredential { credential: Script(own), refund: Never })
}

test sm_pr03_delegation_is_refused() {
  !accepts(
    DelegateCredential {
      credential: Script(own),
      delegate: DelegateBlockProduction { stake_pool: a },
    },
  )
}
