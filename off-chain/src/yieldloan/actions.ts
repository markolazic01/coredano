// Which actions a wallet can take on a position now: STATE_MACHINES.md section
// 1.3 ("Who may do what") crossed with the phase. The backend calls it with
// `{ lender: false, borrower: false }` for the actions anyone may take.
import { phaseOf } from "./time.js";
import type { ActionId, Position } from "./types.js";

export function availableActions(
  p: Pick<Position, "datum">,
  now: number,
  holds: { lender: boolean; borrower: boolean },
): ActionId[] {
  const { datum } = p;
  const phase = phaseOf(datum, now);
  const { terms } = datum;
  const actions: ActionId[] = [];
  const add = (action: ActionId, when: boolean) => {
    if (when) actions.push(action);
  };
  add("take", phase === "waiting");
  add("repay", holds.borrower && (phase === "repay-window" || phase === "grace"));
  add("claim", phase === "claimable" && (holds.lender || terms.proceedsTo !== null));
  add(
    "giveNotice",
    phase === "running" && terms.end.kind === "renewable" && (holds.lender || holds.borrower),
  );
  // SM-P04 (SEC-01): a dated loan's payouts freeze once its repay window opens.
  const dated = datum.state === "active" && datum.due !== null;
  add("setPayouts", holds.lender && (!dated || phase === "before-window"));
  add("close", holds.lender && datum.state !== "active");
  add("withdraw", holds.lender || terms.rewardsTo !== null);
  add("changePool", holds.lender);
  add("changeVote", holds.borrower && datum.state === "active");
  add("transfer", holds.lender || (holds.borrower && datum.state === "active"));
  return actions;
}
