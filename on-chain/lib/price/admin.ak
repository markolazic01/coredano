//// The M-of-N admin (`spec/v1.md` 4.3): the `admin` credential of the
//// Settings and price record instances is `Script(admin hash)`, satisfied
//// by a zero withdrawal from this script (ContractsLibrary
//// `authorization.is_authorized`). `validators/admin.ak` forwards here.

use aiken/crypto.{VerificationKeyHash}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/checks.{members_signed}
use contracts_library/withdraw_zero.{accept_registration}

/// SM-PR03, withdraw handler: at least `threshold` distinct `members` signed
/// the transaction. Non-members are ignored; a member counts once; a
/// threshold outside `1..=distinct members` never passes.
pub fn approves(
  members: List<VerificationKeyHash>,
  threshold: Int,
  self: Transaction,
) -> Bool {
  members_signed(members, threshold, self.extra_signatories)
}

/// SM-PR03, publish handler: the registration that makes the zero
/// withdrawal possible, and nothing else (so it can never be deregistered).
pub fn accepts(certificate: Certificate) -> Bool {
  accept_registration(certificate)
}
