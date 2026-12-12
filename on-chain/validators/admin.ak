//// YieldLoan v1 admin: an M-of-N script behind a zero-withdrawal
//// credential, the `admin` of the Settings and price record instances. See
//// `spec/v1.md` 4.3; the rules are in `lib/price/admin.ak`.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use price/admin as rules

validator admin(members: List<VerificationKeyHash>, threshold: Int) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    rules.approves(members, threshold, self)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    rules.accepts(certificate)
  }

  else(_) {
    fail
  }
}
