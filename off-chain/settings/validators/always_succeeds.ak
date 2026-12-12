//// Test only. Stands in for `yieldloan` in the devnet lifecycle test while
//// its handlers are unimplemented, so the SDK's transactions can be checked
//// against the ledger. Same parameters, so it deploys the same way.

use cardano/assets.{AssetName, PolicyId}

validator always_succeeds(
  _settings_policy: PolicyId,
  _settings_token_name: AssetName,
) {
  mint(_redeemer: Data, _policy_id: PolicyId, _self: Data) {
    True
  }

  spend(_datum: Option<Data>, _redeemer: Data, _own_ref: Data, _self: Data) {
    True
  }

  else(_) {
    True
  }
}
