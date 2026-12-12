//// Stake certificates the loan validator requires of the position's stake
//// script (spec 12.2): Create registers it (SM-C05), Repay resets its vote to
//// AlwaysAbstain (SM-R07), Close deregisters it (SM-X03). Who may publish them
//// is the stake script's rule (spec 4.2); this module only checks that the
//// transaction carries them.

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use cardano/address.{Script}
use cardano/certificate.{
  AlwaysAbstain, Certificate, DelegateBoth, DelegateCredential,
  DelegateRepresentative, DelegateVote, RegisterAndDelegateCredential,
  RegisterCredential, UnregisterCredential,
}

/// The transaction registers `Script(stake)`, alone or together with a
/// delegation.
pub fn registers(certificates: List<Certificate>, stake: ScriptHash) -> Bool {
  list.any(
    certificates,
    fn(c) {
      when c is {
        RegisterCredential { credential, .. } -> credential == Script(stake)
        RegisterAndDelegateCredential { credential, .. } ->
          credential == Script(stake)
        _ -> False
      }
    },
  )
}

/// The transaction deregisters `Script(stake)`.
pub fn deregisters(certificates: List<Certificate>, stake: ScriptHash) -> Bool {
  list.any(
    certificates,
    fn(c) {
      when c is {
        UnregisterCredential { credential, .. } -> credential == Script(stake)
        _ -> False
      }
    },
  )
}

/// The vote a certificate delegates `Script(stake)` to, if it carries one.
fn vote_of(c: Certificate, stake: ScriptHash) -> Option<DelegateRepresentative> {
  when c is {
    DelegateCredential { credential, delegate } ->
      if credential == Script(stake) {
        when delegate is {
          DelegateVote { delegate_representative } ->
            Some(delegate_representative)
          DelegateBoth { delegate_representative, .. } ->
            Some(delegate_representative)
          _ -> None
        }
      } else {
        None
      }
    RegisterAndDelegateCredential { credential, delegate, .. } ->
      if credential == Script(stake) {
        when delegate is {
          DelegateVote { delegate_representative } ->
            Some(delegate_representative)
          DelegateBoth { delegate_representative, .. } ->
            Some(delegate_representative)
          _ -> None
        }
      } else {
        None
      }
    _ -> None
  }
}

/// The transaction delegates the vote of `Script(stake)` to AlwaysAbstain, and
/// to nothing else: the certificates apply in order, so a later vote to a DRep
/// would undo the reset.
pub fn resets_vote(certificates: List<Certificate>, stake: ScriptHash) -> Bool {
  let votes = list.filter_map(certificates, fn(c) { vote_of(c, stake) })
  votes != [] && list.all(votes, fn(v) { v == AlwaysAbstain })
}
