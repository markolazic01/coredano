//// Trial: one script stake credential, three powers.
////
//// - lender: register / deregister, pool delegation, reward withdrawal
//// - borrower: vote (DRep) delegation
//// - treasury: at least 10% of every withdrawal
////
//// Combined certificates (pool + vote in one certificate) need every party
//// whose power they touch: lender AND borrower. A registration combined with
//// a vote delegation needs both too.
////
//// `vote_split` takes authority from signatures; `vote_split_token` takes it
//// from a token sitting in one of the transaction's inputs.

use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{
  Certificate, DelegateBlockProduction, DelegateBoth, DelegateCredential,
  DelegateVote, RegisterAndDelegateCredential, RegisterCredential,
  UnregisterCredential,
}
use cardano/transaction.{Input, Output, Transaction}

/// Which powers a certificate uses: (pool power, vote power).
/// Certificates that are not about a stake credential are refused.
fn powers(certificate: Certificate) -> (Bool, Bool) {
  when certificate is {
    RegisterCredential { .. } | UnregisterCredential { .. } -> (True, False)
    DelegateCredential { delegate, .. } ->
      when delegate is {
        DelegateBlockProduction { .. } -> (True, False)
        DelegateVote { .. } -> (False, True)
        DelegateBoth { .. } -> (True, True)
      }
    RegisterAndDelegateCredential { delegate, .. } ->
      when delegate is {
        DelegateBlockProduction { .. } -> (True, False)
        // registering is a pool-side power, so the lender is always needed
        DelegateVote { .. } | DelegateBoth { .. } -> (True, True)
      }
    _ -> fail @"not a stake certificate"
  }
}

/// The treasury must receive at least 10% of the withdrawn amount, rounded
/// up, summed over the outputs at its address. The rule is on lovelace only,
/// so when 10% is below the minimum-ADA of an output the transaction simply
/// pays the treasury more (the minimum), out of the withdrawer's share.
fn treasury_paid(self: Transaction, treasury: Address, withdrawn: Int) -> Bool {
  let due = ( withdrawn + 9 ) / 10
  let paid =
    list.foldl(
      self.outputs,
      0,
      fn(output: Output, total) {
        if output.address == treasury {
          total + assets.lovelace_of(output.value)
        } else {
          total
        }
      },
    )
  paid >= due
}

fn withdrawn_by(self: Transaction, account: Credential) -> Int {
  expect Some(amount) = pairs.get_first(self.withdrawals, account)
  amount
}

validator vote_split(
  lender: VerificationKeyHash,
  borrower: VerificationKeyHash,
  treasury: Address,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    let (pool, vote) = powers(certificate)
    let by_lender = list.has(self.extra_signatories, lender)
    let by_borrower = list.has(self.extra_signatories, borrower)
    and {
      !pool || by_lender,
      !vote || by_borrower,
    }
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    and {
      list.has(self.extra_signatories, lender),
      treasury_paid(self, treasury, withdrawn_by(self, account)),
    }
  }

  else(_) {
    fail
  }
}

fn holds(self: Transaction, policy: PolicyId, name: AssetName) -> Bool {
  list.any(
    self.inputs,
    fn(input: Input) { assets.quantity_of(input.output.value, policy, name) > 0 },
  )
}

validator vote_split_token(
  pool_policy: PolicyId,
  pool_name: AssetName,
  vote_policy: PolicyId,
  vote_name: AssetName,
  treasury: Address,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    let (pool, vote) = powers(certificate)
    and {
      !pool || holds(self, pool_policy, pool_name),
      !vote || holds(self, vote_policy, vote_name),
    }
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    and {
      holds(self, pool_policy, pool_name),
      treasury_paid(self, treasury, withdrawn_by(self, account)),
    }
  }

  else(_) {
    fail
  }
}
