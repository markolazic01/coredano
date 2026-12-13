// sdk/model, part 2 (continued from lifecycle.model.test.ts): Repay, ClaimDefault and
// GiveNotice, one passing and one failing test per row.
import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { noticeDue } from "./time.js";
import { addresses, principalUnit, terms } from "./test/fixtures.js";
import { Scenario, T0, violations } from "./test/scenario.js";
import { changeValue, lovelaceOf, mapOutputs, withDatum, withMint } from "./test/view.js";
import { buildClaimDefault, buildGiveNotice, buildRepay } from "./tx/position.js";
import {
  S,
  L,
  B,
  atLoan,
  datumOut,
  reDatum,
  withoutInputsHolding,
  refused,
  activeOf,
  dueOf,
} from "./test/lifecycle.js";
import type { ActiveDatum, PositionDatum } from "./types.js";

describe("SM-R Repay", () => {
  it("SM-R01 Repay on an Offer, an Ended or a Renewable without notice is wrong-state", async () => {
    const s = new Scenario();
    const offer = await s.create();
    expect(
      (await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: offer }))).code,
    ).toBe("wrong-state");
    const renewable = await s.loan({ end: { kind: "renewable" } });
    expect(
      (await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: renewable }))).code,
    ).toBe("wrong-state");
  });

  it("SM-R01 the mirror refuses a Repay of a position that is not Active with a due date", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 60_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    if (before === null) throw new Error("no position");
    expect(violations("repay", view, before)).toEqual([]);
    const running = { ...before, datum: { ...activeOf(before.datum), due: null } };
    expect(violations("repay", view, running)).toContain("SM-R01");
  });

  it("SM-R02 NP-03 lower >= due - window and upper <= due + grace; outside is refused", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 61_000);
    const early = await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(early.code).toBe("too-early");
    expect(early.retryAt).toBe(due - 60_000);
    s.at(due - 60_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.validFrom).toBe(due - 60_000);
    expect(violations("repay", view, before)).toEqual([]);
    expect(violations("repay", { ...view, validFrom: due - 60_001 }, before)).toContain("SM-R02");
    expect(violations("repay", { ...view, validTo: due + 60_001 }, before)).toContain("SM-R02");
    expect(violations("repay", { ...view, validTo: null }, before)).toContain("SM-R02");
    s.at(due + 10_000);
    expect(
      (await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("too-late");
  });

  it("SM-R03 burns exactly the current borrower token", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view } = await s.act("repay", id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.mint).toEqual({ [B(id, 0)]: -1n });
  });

  it("SM-R03 NP-04 no burn, another cycle's burn, or a burn of the state or lender token fail", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    for (const broken of [
      withMint(view, B(id, 0), 1n),
      withMint(withMint(view, B(id, 0), 1n), B(id, 1), -1n),
      withMint(view, S(id), -1n),
      withMint(view, L(id), -1n),
    ]) {
      expect(violations("repay", broken, before)).toContain("SM-R03");
    }
  });

  it("SM-R04 KeepLending before until reposts Offer(cycle + 1, expires_at = until)", async () => {
    const s = new Scenario();
    const until = T0 + 3_600_000;
    const id = await s.loan({ end: { kind: "keepLending", until } });
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    const p = await s.position(id);
    expect(p.datum).toMatchObject({ state: "offer", cycle: 1, expiresAt: until });
    expect(p.principalHeld).toBe(terms.principalAmount);
  });

  it("SM-R04 wrong cycle, wrong expires_at, short principal or Ended instead fail", async () => {
    const s = new Scenario();
    const until = T0 + 3_600_000;
    const id = await s.loan({ end: { kind: "keepLending", until } });
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    for (const broken of [
      reDatum(view, (d) => ({ ...d, cycle: 2 })),
      reDatum(view, (d) => ({ ...d, expiresAt: until + 1 }) as PositionDatum),
      changeValue(view, atLoan, (v) => ({ ...v, [principalUnit]: terms.principalAmount - 1n })),
      reDatum(view, (d) => ({ state: "ended", terms: d.terms, cycle: d.cycle, holds: "proceeds" })),
    ]) {
      expect(violations("repay", broken, before)).toContain("SM-R04");
    }
  });

  it("SM-R05 proceeds_to = Some(a): a tagged principal-only payout, Ended(Nothing)", async () => {
    const s = new Scenario();
    const id = await s.loan({ proceedsTo: addresses.other });
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    expect((await s.position(id)).datum).toMatchObject({ state: "ended", holds: "nothing" });
  });

  it("SM-R05 an untagged, short or foreign-token payout, or the principal left behind fail", async () => {
    const s = new Scenario();
    const id = await s.loan({ proceedsTo: addresses.other });
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const payee = (u: UTxO) => u.output.address === addresses.other;
    for (const broken of [
      mapOutputs(view, payee, (u) => withDatum(u, undefined)),
      changeValue(view, payee, (v) => ({ ...v, [principalUnit]: terms.principalAmount - 1n })),
      changeValue(view, payee, (v) => ({ ...v, [`${"ab".repeat(28)}01`]: 1n })),
      reDatum(view, (d) => ({ state: "ended", terms: d.terms, cycle: d.cycle, holds: "proceeds" })),
    ]) {
      expect(violations("repay", broken, before)).toContain("SM-R05");
    }
  });

  it("SM-R06 otherwise Ended(Proceeds) holds state + principal + reserve", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const reserve = (await s.position(id)).reserveLovelace;
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    const p = await s.position(id);
    expect(p.datum).toMatchObject({ state: "ended", holds: "proceeds" });
    expect(p.principalHeld).toBe(terms.principalAmount);
    expect(p.lovelace).toBe(reserve);
  });

  it("SM-R06 a short principal or holds other than Proceeds fail", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    for (const broken of [
      changeValue(view, atLoan, (v) => ({ ...v, [principalUnit]: terms.principalAmount - 1n })),
      reDatum(view, (d) => ({ state: "ended", terms: d.terms, cycle: d.cycle, holds: "nothing" })),
    ]) {
      expect(violations("repay", broken, before)).toContain("SM-R06");
    }
  });

  it("SM-R07 the vote goes to AlwaysAbstain; no certificate or a DRep fail", async () => {
    const s = new Scenario();
    const id = await s.loan({}, { alwaysNoConfidence: null });
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.certs.map((c) => c.kind)).toEqual(["vote"]);
    expect(violations("repay", { ...view, certs: [] }, before)).toContain("SM-R07");
    const drep = {
      ...view,
      certs: view.certs.map((c) => ({ ...c, drep: { type: "NO_CONFIDENCE" } })),
    };
    expect(violations("repay", drep, before)).toContain("SM-R07");
  });

  it("SM-R08 the collateral may leave to a third address", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const p = await s.position(id);
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    const { view } = await s.act("repay", id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id, collateralTo: addresses.other }),
    );
    const out = view.outputs.find((u) => u.output.address === addresses.other);
    expect(out === undefined ? 0n : lovelaceOf(out)).toBe(activeOf(p.datum).collateralLovelace);
  });
});

describe("SM-D ClaimDefault", () => {
  it("SM-D01 NP-06 EC-05 claim from the first slot after grace; one slot earlier fails", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due + 59_000);
    const early = await refused(
      buildClaimDefault(s.ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(early.code).toBe("too-early");
    expect(early.retryAt).toBe(due + 60_000);
    s.at(due + 60_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(view.validFrom).toBe(due + 60_000);
    expect(violations("claim", view, before)).toEqual([]);
    expect(violations("claim", { ...view, validFrom: due + 59_999 }, before)).toContain("SM-D01");
  });

  it("SM-D01 NP-07 a Renewable without notice, an Offer or an Ended cannot be claimed", async () => {
    const s = new Scenario();
    const renewable = await s.loan({ end: { kind: "renewable" } });
    s.advance(3_600_000);
    const error = await refused(
      buildClaimDefault(s.ctx, { ...s.wallet("lender"), positionId: renewable }),
    );
    expect(error.code).toBe("wrong-state");
    const offer = await s.create();
    expect(
      (await refused(buildClaimDefault(s.ctx, { ...s.wallet("lender"), positionId: offer }))).code,
    ).toBe("wrong-state");
  });

  it("SM-D02 proceeds_to = None: the lender takes Ended(Collateral) with state + collateral + reserve", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    const before = await s.position(id);
    s.at(due + 60_000);
    await s.act("claim", id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    const p = await s.position(id);
    expect(p.datum).toMatchObject({ state: "ended", holds: "collateral" });
    expect(p.lovelace).toBe(before.lovelace);
  });

  it("SM-D02 no lender token, a short collateral or holds wrong fail; a keeper is not-holder", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due + 60_000);
    expect(
      (await refused(buildClaimDefault(s.ctx, { ...s.wallet("keeper"), positionId: id }))).code,
    ).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    for (const broken of [
      withoutInputsHolding(view, L(id)),
      changeValue(view, atLoan, (v) => ({ ...v, lovelace: (v.lovelace ?? 0n) - 1n })),
      reDatum(view, (d) => ({ state: "ended", terms: d.terms, cycle: d.cycle, holds: "nothing" })),
    ]) {
      expect(violations("claim", broken, before)).toContain("SM-D02");
    }
  });

  it("SM-D03 proceeds_to = Some(a): anyone claims, a gets the collateral tagged, Ended(Nothing)", async () => {
    const s = new Scenario();
    const id = await s.loan({ proceedsTo: addresses.other });
    const p = await s.position(id);
    const { due } = await dueOf(s, id);
    s.at(due + 60_000);
    const { view } = await s.act("claim", id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    const paid = view.outputs.find((u) => u.output.address === addresses.other);
    expect(paid === undefined ? 0n : lovelaceOf(paid)).toBe(activeOf(p.datum).collateralLovelace);
    expect((await s.position(id)).datum).toMatchObject({ state: "ended", holds: "nothing" });
  });

  it("SM-D03 an untagged, short or foreign-token payout fails", async () => {
    const s = new Scenario();
    const id = await s.loan({ proceedsTo: addresses.other });
    const { due } = await dueOf(s, id);
    s.at(due + 60_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    const payee = (u: UTxO) => u.output.address === addresses.other;
    for (const broken of [
      mapOutputs(view, payee, (u) => withDatum(u, undefined)),
      changeValue(view, payee, (v) => ({ ...v, lovelace: (v.lovelace ?? 0n) - 1n })),
      changeValue(view, payee, (v) => ({ ...v, [`${"ab".repeat(28)}01`]: 1n })),
    ]) {
      expect(violations("claim", broken, before)).toContain("SM-D03");
    }
  });

  it("SM-D04 nothing is minted or burned: the borrower token stays, inert", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due + 60_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(view.mint).toEqual({});
    expect(violations("claim", withMint(view, B(id, 0), -1n), before)).toContain("SM-D04");
  });
});

describe("SM-N GiveNotice", () => {
  it("SM-N01 NP-09 only a Renewable without notice: PayBack, KeepLending and a second notice are refused", async () => {
    const s = new Scenario();
    const payBack = await s.loan();
    expect(
      (
        await refused(
          buildGiveNotice(s.ctx, { ...s.wallet("lender"), positionId: payBack, as: "lender" }),
        )
      ).code,
    ).toBe("not-renewable");
    const id = await s.loan({ end: { kind: "renewable" } });
    await s.act("notice", id, (ctx) =>
      buildGiveNotice(ctx, { ...s.wallet("lender"), positionId: id, as: "lender" }),
    );
    const twice = await refused(
      buildGiveNotice(s.ctx, { ...s.wallet("borrower"), positionId: id, as: "borrower" }),
    );
    expect(twice.code).toBe("notice-given");
  });

  it("SM-N01 the mirror refuses notice on a position with a due date", async () => {
    const s = new Scenario();
    const id = await s.loan({ end: { kind: "renewable" } });
    const { view, before } = await s.dry(id, (ctx) =>
      buildGiveNotice(ctx, { ...s.wallet("lender"), positionId: id, as: "lender" }),
    );
    if (before === null) throw new Error("no position");
    const noticed = { ...before, datum: { ...activeOf(before.datum), due: T0 } };
    expect(violations("notice", view, noticed)).toContain("SM-N01");
  });

  it("SM-N02 the lender or the current borrower gives notice; neither fails", async () => {
    const s = new Scenario();
    const id = await s.loan({ end: { kind: "renewable" } });
    expect(
      (
        await refused(
          buildGiveNotice(s.ctx, { ...s.wallet("keeper"), positionId: id, as: "lender" }),
        )
      ).code,
    ).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildGiveNotice(ctx, { ...s.wallet("borrower"), positionId: id, as: "borrower" }),
    );
    expect(violations("notice", view, before)).toEqual([]);
    expect(violations("notice", withoutInputsHolding(view, B(id, 0)), before)).toContain("SM-N02");
  });

  it("SM-N03 NP-08 NP-19 due on a period end; any other change fails; Settings changes do not apply", async () => {
    const s = new Scenario();
    const id = await s.loan({ end: { kind: "renewable" } });
    s.setSettings({ noticeMs: 3_600_000 });
    const { view, before } = await s.dry(id, (ctx) =>
      buildGiveNotice(ctx, { ...s.wallet("lender"), positionId: id, as: "lender" }),
    );
    if (before === null) throw new Error("no position");
    const d = activeOf(before.datum);
    // The loan's clock (2 min notice), not the new Settings (1 h).
    expect(activeOf(datumOut(view)).due).toBe(noticeDue(d, view.validTo ?? 0));
    expect(violations("notice", view, before)).toEqual([]);
    for (const broken of [
      reDatum(view, (x) => ({ ...activeOf(x), due: (activeOf(x).due ?? 0) + terms.termMs })),
      reDatum(view, (x) => ({ ...activeOf(x), due: (activeOf(x).due ?? 0) - terms.termMs })),
      reDatum(view, (x) => ({ ...activeOf(x), collateralLovelace: 1n })),
      reDatum(view, (x) => ({ ...activeOf(x), cycle: 3 })),
      changeValue(view, atLoan, (v) => ({ ...v, lovelace: (v.lovelace ?? 0n) - 1n })),
    ]) {
      expect(violations("notice", broken, before)).toContain("SM-N03");
    }
  });

  it("EC-06 notice 1 ms too late for a period end lands on the next one", () => {
    const d: ActiveDatum = {
      state: "active",
      terms: { ...terms, end: { kind: "renewable" } },
      cycle: 0,
      collateralLovelace: 1n,
      openedAt: 0,
      due: null,
      clock: { repayWindowMs: 60_000, graceMs: 60_000, noticeMs: 120_000 },
    };
    expect(noticeDue(d, 180_000)).toBe(300_000);
    expect(noticeDue(d, 180_001)).toBe(600_000);
    expect(noticeDue(d, 0)).toBe(300_000);
  });
});
