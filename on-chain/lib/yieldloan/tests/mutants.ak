//// Tests that kill the mutants `scripts/mutate-onchain.mjs` found surviving
//// (`just -f on-chain/Justfile deep`). Each is named after the rule it pins.

use cardano/transaction.{Transaction}
use yieldloan/tests/fixtures as f
use yieldloan/types.{Active, LoanClock, ProtocolSettings, Take}

/// Take after Settings changed the repay window to `window_ms`; the Active
/// output copies the new window, so only the term-versus-window rule decides.
fn take_with_window(window_ms: Int) -> Bool {
  let tx = f.take_tx()
  expect [_, borrower_out] = tx.outputs
  let clock = LoanClock { ..f.clock(), repay_window_ms: window_ms }
  f.spend(
    f.offer_datum(f.terms(), 0),
    Take,
    Transaction {
      ..tx,
      reference_inputs: [
        f.settings_input(
          ProtocolSettings {
            ..f.protocol_settings(),
            repay_window_ms: window_ms,
          },
        ),
        f.price_input(f.price()),
      ],
      outputs: [
        f.output(
          f.loan_address(),
          f.active_value(),
          Active {
            terms: f.terms(),
            cycle: 0,
            collateral_lovelace: f.collateral,
            opened_at: f.take_upper,
            due: Some(f.due),
            clock,
          },
        ),
        borrower_out,
      ],
    },
  )
}

// Survivor `take.ak cond: terms.term_ms > clock.repay_window_ms => True` and
// `cmp: > => >=`: the existing SM-G07 test failed on the output datum.
test sm_g07_take_term_one_ms_longer_than_the_window_passes() {
  take_with_window(f.term_ms - 1)
}

test sm_g07_take_term_equal_to_the_window_fails() fail {
  take_with_window(f.term_ms)
}
