---
name: interrogate
description: Adversarial review of a diff. Reviewers try to break the change; a finding survives only with a command and its output that prove it. Run before pushing changes to on-chain/ or off-chain/src/yieldloan/tx/, or when asked to "interrogate", "try to break" or "red-team" a change.
---

# Interrogate a diff

The goal is not a review that sounds thorough. It is a short list of breaks that are real, each with the proof attached. No proof, no finding.

## 1. Fix the target

- The diff: `git diff origin/master...HEAD` (or the range or PR the user names). List the changed files.
- The contract the diff must keep: the `spec/v1.md` sections it touches, the `SM-*` / `NP-*` / `EC-*` ids in `docs/v1/STATE_MACHINES.md` for those files, and `docs/v1/INTERFACES.md` for shared shapes. Read them before attacking; a break is a gap between the change and these.

## 2. Attack in parallel

Start one reviewer subagent per angle that the diff touches (skip angles it cannot affect). Give each the diff range, the spec sections and rule ids above, and this instruction: "Try to break this change. Report only what you can prove with a command you ran and its output. Do not edit tracked files; write scratch tests under the scratchpad or a throwaway branch."

Angles for this repo:

1. **Value leaves where it should not** (validators): double satisfaction across two script inputs, a continuing output with less value or another address, a token minted or burned outside its one allowed path, collateral released without the repay or claim condition.
2. **Forged or stale data**: a datum or redeemer the validator accepts but the spec forbids; a price record read when stale, or read outside "take"; a reference input that can be swapped.
3. **Time**: validity ranges at the boundaries (repay window open/close, claim-from, notice due, expiry); off-by-one slot vs millisecond; the devnet's 1 day = 1 minute.
4. **Builder vs validator**: a transaction the SDK builds (`off-chain/src/yieldloan/tx/`) that the validator rejects, or one the validator accepts that the SDK would never build (the attacker's view); fee, min-ADA and change edge cases; MeshJS 2.0.1 quirks.
5. **Never-possible items**: each `NP-*` id the diff touches; try to make it possible.
6. **Tests that pass for the wrong reason**: a test named after a rule that would still pass if the rule were deleted (prove it: delete or flip the check, run the test, show it still passes).

## 3. What counts as proof

A finding is kept only with all of:

- **Claim**: one sentence, naming the rule id or spec section broken.
- **Command**: exactly what was run, e.g. `cd on-chain && aiken check -m <test>`, `cd off-chain && npx vitest run <file> -t <name>`, a scratch script against a devnet stack (side ports only, own wallets; never `just demo`, `just demo-down` or bare `yaci-devkit`).
- **Output**: the relevant lines, unedited, showing the break (a validator accepting what it must reject, a test passing after its check was removed, a tx the validator refuses).

Drop anything that is a style point, a "could", a hypothetical without a run, or a duplicate. If a reviewer cannot reproduce its own claim, the claim is dropped, not softened.

## 4. Report

```
Interrogated <range> · <n> angles · <k> findings survived

1. <claim> (<rule id / spec section>)
   $ <command>
   <output lines>
   Fix: <one line>
```

Then "Dropped: <n> claims without proof" in one line. With zero survivors, say so plainly; do not pad. Each surviving finding becomes a failing test in the fix (rule 6 of `AGENTS.md`), named after its rule id.
