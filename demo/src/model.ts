// An executable model of spec 4.1 as the backend reports it (PositionView), used to test the
// seeding runner without a chain: actions refuse exactly when the validator would.
import type { PositionView } from "./api.js";
import { activePhase, DEVNET_CLOCK, noticeDue, timeline } from "./clock.js";
import { OFFER_LIFETIME_MS, type Scenario, type StepKind } from "./scenarios.js";

/** The SDK sets a Take's upper bound this far ahead; `opened_at` is that bound (spec 12.6). */
export const UPPER_AHEAD_MS = 30_000;

export interface ModelPosition {
  id: string;
  scenario: Scenario;
  state: PositionView["state"];
  cycle: number;
  outcome: PositionView["outcome"];
  holds: PositionView["holds"];
  expiresAt: number;
  until: number | null;
  openedAt: number | null;
  due: number | null;
  lender: string;
  borrower: string | null;
}

export type ModelView = Pick<
  PositionView,
  | "id"
  | "state"
  | "phase"
  | "cycle"
  | "outcome"
  | "holds"
  | "due"
  | "repayFrom"
  | "claimFrom"
  | "holders"
  | "terms"
>;

export class ModelChain {
  readonly positions: ModelPosition[] = [];
  constructor(readonly addressOf: (label: string) => string) {}

  view(p: ModelPosition, now: number): ModelView {
    const s = p.scenario;
    const t = p.due === null ? null : timeline(p.due, DEVNET_CLOCK);
    const phase: PositionView["phase"] =
      p.state === "offer"
        ? now < p.expiresAt
          ? "waiting"
          : "expired"
        : p.state === "active"
          ? activePhase(p.due, now, DEVNET_CLOCK)
          : p.state;
    return {
      id: p.id,
      state: p.state,
      phase,
      cycle: p.cycle,
      outcome: p.outcome,
      holds: p.holds,
      due: p.state === "active" ? p.due : null,
      repayFrom: p.state === "active" ? (t?.repayFrom ?? null) : null,
      claimFrom: p.state === "active" ? (t?.claimFrom ?? null) : null,
      holders: { lender: p.state === "closed" ? null : p.lender, borrower: p.borrower },
      terms: {
        principalAmount: (BigInt(s.amountUsdc) * 1_000_000n).toString(),
        ratioBps: s.ratioBps,
        termMs: s.termMs,
        termDays: null,
        end:
          s.end === "keepLending" ? { kind: "keepLending", until: p.until ?? 0 } : { kind: s.end },
        rewardsTo: null,
        proceedsTo: s.proceedsTo === null ? null : this.addressOf(s.proceedsTo),
      },
    };
  }

  views(now: number): ModelView[] {
    return this.positions.map((p) => this.view(p, now));
  }

  /** Applies one action as the chain would; throws when the validator would refuse it. */
  act(s: Scenario, step: StepKind, actor: string, id: string | null, now: number): void {
    const upper = now + UPPER_AHEAD_MS;
    if (step === "create") {
      if (actor !== s.lender) throw new Error("create by someone else");
      this.positions.push({
        id: `${s.id}#${String(this.positions.length)}`,
        scenario: s,
        state: "offer",
        cycle: 0,
        outcome: null,
        holds: null,
        expiresAt: now + OFFER_LIFETIME_MS,
        until: s.keepLendingMs === null ? null : now + s.keepLendingMs,
        openedAt: null,
        due: null,
        lender: this.addressOf(actor),
        borrower: null,
      });
      return;
    }
    const p = this.positions.find((x) => x.id === id);
    if (p === undefined) throw new Error("no such position");
    const phase = this.view(p, now).phase;
    const isLender = p.lender === this.addressOf(actor);
    const isBorrower = p.borrower === this.addressOf(actor);
    switch (step) {
      case "take":
        if (p.state !== "offer" || phase !== "waiting") throw new Error(`take refused in ${phase}`);
        p.state = "active";
        p.openedAt = upper;
        p.due = s.end === "renewable" ? null : upper + s.termMs;
        p.borrower = this.addressOf(actor);
        return;
      case "notice":
        if (p.state !== "active" || s.end !== "renewable" || p.due !== null)
          throw new Error("notice refused");
        if (!isLender && !isBorrower) throw new Error("notice by a stranger");
        p.due = noticeDue(p.openedAt ?? 0, s.termMs, upper, DEVNET_CLOCK.noticeMs);
        return;
      case "repay": {
        if (p.state !== "active" || p.due === null) throw new Error("repay refused: no due");
        const t = timeline(p.due, DEVNET_CLOCK);
        if (now < t.repayFrom || now >= t.claimFrom) throw new Error(`repay refused in ${phase}`);
        if (!isBorrower) throw new Error("repay without the borrower token");
        if (s.end === "keepLending" && p.until !== null && upper < p.until) {
          p.state = "offer";
          p.cycle += 1;
          p.expiresAt = p.until;
          p.borrower = null;
        } else {
          p.state = "ended";
          p.holds = s.proceedsTo === null ? "proceeds" : "nothing";
        }
        p.outcome = "repaid";
        p.due = null;
        return;
      }
      case "claim":
        if (p.state !== "active" || phase !== "claimable")
          throw new Error(`claim refused in ${phase}`);
        if (!isLender && s.proceedsTo === null) throw new Error("claim without the lender token");
        p.state = "ended";
        p.holds = s.proceedsTo === null ? "collateral" : "nothing";
        p.outcome = "defaulted";
        return;
      case "close":
        if (p.state === "active" || p.state === "closed")
          throw new Error(`close refused from ${p.state}`);
        if (!isLender) throw new Error("close without the lender token");
        if (p.state === "offer" && p.outcome === null) p.outcome = "cancelled";
        p.state = "closed";
        return;
      case "transfer-lender":
        if (!isLender || s.buyer === null) throw new Error("transfer by a non-holder");
        p.lender = this.addressOf(s.buyer);
        return;
    }
  }
}
