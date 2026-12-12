// Every state transition the indexer can see (spec 4.1, STATE_MACHINES.md 1.1), named from the
// datum spent and the datum produced: a passing case per transition and the pairs no valid
// transaction makes.
import { describe, expect, it } from "vitest";
import type { PositionDatum } from "../src/domain.js";
import { classify } from "../src/transitions.js";
import { CLOCK, PAYEE, activeDatum, endedDatum, keepLending, offerDatum } from "./fakes.js";

const T = 1_000_000;
const offer = offerDatum();
const active = activeDatum({}, { openedAt: T, due: T + 1_800_000 });
const due = T + 1_800_000;
const claimFrom = due + CLOCK.graceMs;

describe("classify: transitions of a position (spec 4.1)", () => {
  it("SM-C01 Create: nothing to an Offer of cycle 0 is `created`", () => {
    expect(classify(null, offer, T)).toEqual({
      type: "created",
      cycle: 0,
      detail: { principalAmount: "100000000", expiresAt: 2_000_000_000_000 },
    });
  });

  it("SM-C02 Create never mints straight into Active or Ended", () => {
    expect(classify(null, active, T)).toBeNull();
    expect(classify(null, endedDatum("proceeds"), T)).toBeNull();
    expect(classify(null, null, T)).toBeNull();
  });

  it("SM-T07 Take: Offer to Active of the same cycle is `taken`, with the collateral and due", () => {
    expect(classify(offer, active, T)).toEqual({
      type: "taken",
      cycle: 0,
      detail: { collateralLovelace: "150000000", openedAt: T, due },
    });
  });

  it("SM-T06 Take keeps the cycle: Offer to Active of another cycle is no transition", () => {
    expect(classify(offer, activeDatum({}, { cycle: 1 }), T)).toBeNull();
  });

  it("SM-R06 Repay with proceeds_to None: Active to Ended(Proceeds) is `repaid`", () => {
    expect(classify(active, endedDatum("proceeds"), due)).toEqual({
      type: "repaid",
      cycle: 0,
      detail: { holds: "proceeds" },
    });
  });

  it("SM-R05 Repay with proceeds_to Some: Ended(Nothing) before due + grace is `repaid`", () => {
    const paid = activeDatum({ proceedsTo: PAYEE }, { openedAt: T, due });
    expect(classify(paid, endedDatum("nothing", { proceedsTo: PAYEE }), claimFrom - 1)?.type).toBe(
      "repaid",
    );
  });

  it("SM-D03 ClaimDefault with proceeds_to Some: Ended(Nothing) at due + grace is `claimed`", () => {
    const paid = activeDatum({ proceedsTo: PAYEE }, { openedAt: T, due });
    expect(classify(paid, endedDatum("nothing", { proceedsTo: PAYEE }), claimFrom)?.type).toBe(
      "claimed",
    );
  });

  it("SM-D02 ClaimDefault with proceeds_to None: Active to Ended(Collateral) is `claimed`", () => {
    expect(classify(active, endedDatum("collateral"), claimFrom)).toEqual({
      type: "claimed",
      cycle: 0,
      detail: { holds: "collateral" },
    });
  });

  it("SM-R04 Repay before `until`: Active to Offer of cycle + 1 is `reposted`", () => {
    const kl = activeDatum({ end: keepLending(T * 10) }, { openedAt: T, due });
    const reposted = offerDatum({ end: keepLending(T * 10) }, 1, T * 10);
    expect(classify(kl, reposted, due)).toEqual({
      type: "reposted",
      cycle: 0,
      detail: { nextCycle: 1, expiresAt: T * 10 },
    });
  });

  it("NP-10 a repost never keeps the cycle or skips one", () => {
    const kl = activeDatum({ end: keepLending(T * 10) }, { openedAt: T, due });
    expect(classify(kl, offerDatum({}, 0), due)).toBeNull();
    expect(classify(kl, offerDatum({}, 2), due)).toBeNull();
  });

  it("SM-N03 GiveNotice: Active with due None to Active with due Some is `notice`", () => {
    const running = activeDatum({ end: { kind: "renewable" } }, { openedAt: T });
    const noticed: PositionDatum = { ...running, due: T + 3_600_000 } as PositionDatum;
    expect(classify(running, noticed, T + 5)).toEqual({
      type: "notice",
      cycle: 0,
      detail: { due: T + 3_600_000 },
    });
  });

  it.each([
    ["Offer", offerDatum(), offerDatum({ rewardsTo: PAYEE })],
    ["Active", active, activeDatum({ proceedsTo: PAYEE }, { openedAt: T, due })],
    ["Ended", endedDatum("proceeds"), endedDatum("proceeds", { rewardsTo: PAYEE })],
  ])("SM-P02 SetPayouts on %s: same state and cycle is `payouts`", (_s, before, after) => {
    expect(classify(before, after, T)).toEqual({
      type: "payouts",
      cycle: 0,
      detail: { rewardsTo: after.terms.rewardsTo, proceedsTo: after.terms.proceedsTo },
    });
  });

  it("SM-X01 Close from Offer or Ended is `closed`", () => {
    expect(classify(offer, null, T)).toEqual({
      type: "closed",
      cycle: 0,
      detail: { from: "offer" },
    });
    expect(classify(endedDatum("collateral"), null, T)).toEqual({
      type: "closed",
      cycle: 0,
      detail: { from: "ended" },
    });
  });

  it("SM-X01 Close from Active is no transition", () => {
    expect(classify(active, null, T)).toBeNull();
  });

  it("an Ended position never comes back to life", () => {
    expect(classify(endedDatum("proceeds"), offer, T)).toBeNull();
    expect(classify(endedDatum("proceeds"), active, T)).toBeNull();
    expect(classify(endedDatum("proceeds"), endedDatum("proceeds", {}, 1), T)).toBeNull();
  });

  it("an Offer never ends without a loan", () => {
    expect(classify(offer, endedDatum("proceeds"), T)).toBeNull();
  });

  it("SM-R01 / NP-07 a renewable loan without notice never ends (no repay, no claim)", () => {
    const running = activeDatum({ end: { kind: "renewable" }, proceedsTo: PAYEE }, { openedAt: T });
    expect(classify(running, endedDatum("nothing", { proceedsTo: PAYEE }), T * 99)).toBeNull();
    expect(classify(running, endedDatum("collateral"), T * 99)).toBeNull();
  });

  it("an Active to Active of another cycle is no transition", () => {
    expect(classify(active, activeDatum({}, { cycle: 1, openedAt: T, due }), T)).toBeNull();
  });
});
