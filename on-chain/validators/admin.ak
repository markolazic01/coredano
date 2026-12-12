//// YieldLoan v1 admin: an M-of-N script behind a zero-withdrawal credential,
//// the `admin` of the Settings and price record instances. See `spec/v1.md`
//// section 4.3.
////
//// INTERFACE STUB (freeze step 0): the signature is frozen. Stream 1b
//// replaces the bodies: `withdraw` passes when
//// `smart_wallet/checks.members_signed(members, threshold, extra_signatories)`;
//// `publish` is `withdraw_zero.accept_registration`.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}

validator admin(members: List<VerificationKeyHash>, threshold: Int) {
  withdraw(_redeemer: Data, _account: Credential, _tx: Transaction) {
    trace @"stub: stream 1b implements spec/v1.md 4.3": members, threshold
    fail
  }

  publish(_redeemer: Data, _certificate: Certificate, _tx: Transaction) {
    trace @"stub: stream 1b implements spec/v1.md 4.3": members, threshold
    fail
  }

  else(_) {
    fail
  }
}
