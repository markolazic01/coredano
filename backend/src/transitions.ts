// What a transaction did to a position, read from the datum it spent and the datum it produced
// (spec 4.1 transitions, STATE_MACHINES.md 1.1). The indexer never sees redeemers: the pair of
// datums and the block time are enough, because every transition has a distinct shape.
import type { PositionDatum } from "./domain.js";

export type EventType =
  | "created"
  | "taken"
  | "repaid"
  | "reposted"
  | "claimed"
  | "notice"
  | "payouts"
  | "closed"
  | "withdrawn"
  | "pool"
  | "vote"
  | "transferred";

export type EventDetail = Record<string, string | number | null>;

export interface Transition {
  type: EventType;
  /** The cycle the event belongs to: the loan's cycle for take, repay, claim and repost. */
  cycle: number;
  detail: EventDetail;
}

const payouts = (d: PositionDatum): EventDetail => ({
  rewardsTo: d.terms.rewardsTo,
  proceedsTo: d.terms.proceedsTo,
});

/**
 * Names the transition from `prev` (null: the transaction minted the state token) to `next`
 * (null: it burned it), at the block time `time`. Null for a pair no valid transaction makes;
 * the caller logs it and keeps the new state.
 */
export function classify(
  prev: PositionDatum | null,
  next: PositionDatum | null,
  time: number,
): Transition | null {
  if (prev === null) {
    // Create mints the state token into an Offer of cycle 0 (SM-C01, SM-C02).
    if (next?.state !== "offer") return null;
    return {
      type: "created",
      cycle: next.cycle,
      detail: {
        principalAmount: next.terms.principalAmount.toString(),
        expiresAt: next.expiresAt,
      },
    };
  }
  if (next === null) {
    // Close burns the state token, from Offer or Ended only (SM-X01).
    if (prev.state === "active") return null;
    return { type: "closed", cycle: prev.cycle, detail: { from: prev.state } };
  }

  switch (prev.state) {
    case "offer":
      if (next.state === "active" && next.cycle === prev.cycle) {
        return {
          type: "taken",
          cycle: next.cycle,
          detail: {
            collateralLovelace: next.collateralLovelace.toString(),
            openedAt: next.openedAt,
            due: next.due,
          },
        };
      }
      if (next.state === "offer" && next.cycle === prev.cycle) {
        return { type: "payouts", cycle: prev.cycle, detail: payouts(next) };
      }
      return null;

    case "active":
      if (next.state === "offer" && next.cycle === prev.cycle + 1) {
        // Repay of a KeepLending loan before `until` reposts it (SM-R04).
        return {
          type: "reposted",
          cycle: prev.cycle,
          detail: { nextCycle: next.cycle, expiresAt: next.expiresAt },
        };
      }
      // Repay and ClaimDefault both need a due date (SM-R01, SM-D01, NP-07).
      if (next.state === "ended" && next.cycle === prev.cycle && prev.due !== null) {
        return {
          type: endedBy(prev.due + prev.clock.graceMs, next.holds, time),
          cycle: prev.cycle,
          detail: { holds: next.holds },
        };
      }
      if (next.state === "active" && next.cycle === prev.cycle) {
        if (prev.due === null && next.due !== null) {
          return { type: "notice", cycle: prev.cycle, detail: { due: next.due } };
        }
        return { type: "payouts", cycle: prev.cycle, detail: payouts(next) };
      }
      return null;

    case "ended":
      if (next.state === "ended" && next.cycle === prev.cycle) {
        return { type: "payouts", cycle: prev.cycle, detail: payouts(next) };
      }
      return null;
  }
}

/**
 * Repay ends with Proceeds or Nothing; ClaimDefault with Collateral or Nothing (SM-R05, SM-R06,
 * SM-D02, SM-D03). `Nothing` is told apart by time: a Repay's validity ends by `due + grace`,
 * so its block is before it; a claim's validity starts at `due + grace` or later (SM-R02, SM-D01).
 */
function endedBy(
  claimFrom: number,
  holds: "nothing" | "proceeds" | "collateral",
  time: number,
): "repaid" | "claimed" {
  if (holds === "proceeds") return "repaid";
  if (holds === "collateral") return "claimed";
  return time >= claimFrom ? "claimed" : "repaid";
}
