// sdk/model, part 2 (continued from lifecycle.model.test.ts): SetPayouts, the general
// rows and the NP / EC rows, one passing and one failing test per row.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { errorCopy } from "./errors.js";
import { stakeScript } from "./scripts.js";
import { claimFrom, dueAtTake, repayWindow } from "./time.js";
import {
  addresses,
  deployment,
  principalUnit,
  settings as devnet,
  terms,
} from "./test/fixtures.js";
import { Scenario, T0, violations } from "./test/scenario.js";
import { changeValue, mapOutputs, withMint } from "./test/view.js";
import {
  buildClaimDefault,
  buildClose,
  buildCreate,
  buildGiveNotice,
  buildRepay,
  buildSetPayouts,
  buildTake,
} from "./tx/position.js";
import { buildDelegatePool, buildDelegateVote, buildWithdrawRewards } from "./tx/stake.js";
import { buildTransfer } from "./tx/transfer.js";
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
  createW,
} from "./test/lifecycle.js";
import type { ActiveDatum } from "./types.js";

describe("SM-P SetPayouts", () => {
  it("SM-P01 SM-P02 the lender changes the payouts in Offer, Active and Ended; nothing else moves", async () => {
    const s = new Scenario();
    const id = await s.create();
    const change = (ctx: Parameters<typeof buildSetPayouts>[0]) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: addresses.other,
        proceedsTo: addresses.keeper,
      });
    await s.act("setPayouts", id, change);
    await s.take(id);
    await s.act("setPayouts", id, (ctx) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: null,
        proceedsTo: null,
      }),
    );
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    await s.act("setPayouts", id, change);
    const p = await s.position(id);
    expect(p.datum.terms).toMatchObject({
      rewardsTo: addresses.other,
      proceedsTo: addresses.keeper,
    });
  });

  it("SM-P01 without the lender token it is refused and flagged", async () => {
    const s = new Scenario();
    const id = await s.loan();
    expect(
      (
        await refused(
          buildSetPayouts(s.ctx, {
            ...s.wallet("borrower"),
            positionId: id,
            rewardsTo: null,
            proceedsTo: null,
          }),
        )
      ).code,
    ).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: null,
        proceedsTo: null,
      }),
    );
    expect(violations("setPayouts", withoutInputsHolding(view, L(id)), before)).toContain("SM-P01");
  });

  it("SM-P02 NP-08 another field, the cycle, the collateral, the value or the address changed fail", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { view, before } = await s.dry(id, (ctx) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: addresses.other,
        proceedsTo: null,
      }),
    );
    for (const broken of [
      reDatum(view, (d) => ({ ...d, terms: { ...d.terms, ratioBps: 40_000 } })),
      reDatum(view, (d) => ({ ...d, cycle: 1 })),
      reDatum(view, (d) => ({ ...activeOf(d), collateralLovelace: 1n })),
      changeValue(view, atLoan, (v) => ({ ...v, lovelace: (v.lovelace ?? 0n) + 1n })),
      mapOutputs(view, atLoan, (u) => ({
        ...u,
        output: { ...u.output, address: deployment.loan.address },
      })),
    ]) {
      expect(violations("setPayouts", broken, before)).toContain("SM-P02");
    }
  });

  it("SM-P03 a payout to the loan script is refused (bad-terms) and flagged", async () => {
    const s = new Scenario();
    const id = await s.create();
    expect(
      (
        await refused(
          buildSetPayouts(s.ctx, {
            ...s.wallet("lender"),
            positionId: id,
            rewardsTo: deployment.loan.address,
            proceedsTo: null,
          }),
        )
      ).code,
    ).toBe("bad-terms");
    const { view, before } = await s.dry(id, (ctx) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: addresses.other,
        proceedsTo: null,
      }),
    );
    const toScript = reDatum(view, (d) => ({
      ...d,
      terms: { ...d.terms, proceedsTo: deployment.loan.address },
    }));
    expect(violations("setPayouts", toScript, before)).toContain("SM-P03");
  });
});

describe("SM-P04 SetPayouts before the repay window (SEC-01)", () => {
  const payouts = (s: Scenario, id: string) => (ctx: Parameters<typeof buildSetPayouts>[0]) =>
    buildSetPayouts(ctx, {
      ...s.wallet("lender"),
      positionId: id,
      rewardsTo: addresses.other,
      proceedsTo: null,
    });

  it("SM-P04 sec_01 a dated Active passes before the window, with an upper bound at or before it opens", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { d, due } = await dueOf(s, id);
    const { view, before } = await s.dry(id, payouts(s, id));
    expect(view.validTo).not.toBeNull();
    expect(view.validTo ?? Infinity).toBeLessThanOrEqual(due - d.clock.repayWindowMs);
    expect(violations("setPayouts", view, before)).toEqual([]);
    await s.act("setPayouts", id, payouts(s, id));
  });

  it("SM-P04 sec_01 inside the repay window and in grace it is refused (too-late) and flagged", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { d, due } = await dueOf(s, id);
    const { view, before } = await s.dry(id, payouts(s, id));
    for (const at of [due - d.clock.repayWindowMs, due - 1, due + d.clock.graceMs - 1]) {
      s.at(at);
      const error = await refused(payouts(s, id)(s.ctx));
      expect(error.code).toBe("too-late");
      expect(errorCopy(error)).toBe("Payouts cannot change once the repay window is open.");
    }
    const opens = due - d.clock.repayWindowMs;
    for (const validTo of [opens + 1, due, null]) {
      expect(violations("setPayouts", { ...view, validTo }, before)).toContain("SM-P04");
    }
  });

  it("SM-P04 sec_01 Offer, Ended and a Renewable Active without notice need no range", async () => {
    const s = new Scenario();
    const offer = await s.create();
    expect((await s.dry(offer, payouts(s, offer))).view.validTo).toBeNull();
    await s.act("setPayouts", offer, payouts(s, offer));
    const renewable = await s.loan({ end: { kind: "renewable" } });
    expect((await s.dry(renewable, payouts(s, renewable))).view.validTo).toBeNull();
    await s.act("setPayouts", renewable, payouts(s, renewable));
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    expect((await s.dry(id, payouts(s, id))).view.validTo).toBeNull();
    await s.act("setPayouts", id, payouts(s, id));
  });
});

describe("SM-G general", () => {
  it("SM-G01 one position per transaction: a second loan input fails", async () => {
    const s = new Scenario();
    const id = await s.create();
    const other = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(violations("close", view, before)).toEqual([]);
    const second = s.chain.holder(S(other));
    if (second === undefined) throw new Error("no second position");
    expect(violations("close", { ...view, inputs: [...view.inputs, second] }, before)).toContain(
      "SM-G01",
    );
  });

  it("SM-G05 EC-13 pause blocks Create and Take only; every other action passes", async () => {
    const s = new Scenario();
    const id = await s.loan({ end: { kind: "renewable" } });
    const offer = await s.create();
    const payBack = await s.loan();
    const defaulted = await s.loan();
    s.setSettings({ paused: true });
    expect((await refused(buildCreate(s.ctx, createW(s)))).code).toBe("paused");
    expect(
      (await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: offer }))).code,
    ).toBe("paused");
    s.reward(id, 10_000_000n);
    await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    await s.act("stake", id, (ctx) =>
      buildDelegatePool(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        pool: "pool1pu5jlj4q9w9jlxeu370a3c9myx47md5j5m2str0naunn2q3lkdy",
      }),
    );
    await s.act("stake", id, (ctx) =>
      buildDelegateVote(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        drep: { alwaysAbstain: null },
      }),
    );
    await s.act("setPayouts", id, (ctx) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: addresses.other,
        proceedsTo: null,
      }),
    );
    await s.act("notice", id, (ctx) =>
      buildGiveNotice(ctx, { ...s.wallet("lender"), positionId: id, as: "lender" }),
    );
    await s.act("close", offer, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: offer }),
    );
    const { due } = await dueOf(s, payBack);
    s.at(due - 30_000);
    await s.act("repay", payBack, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: payBack }),
    );
    s.at(due + 60_000);
    await s.act("claim", defaulted, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("lender"), positionId: defaulted }),
    );
  });

  it("SM-G07 for admitted Settings and terms: opened_at < due - window < due < due + grace, windows touch", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 40 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (openedAt, window, grace, extra) => {
          const termMs = window + extra;
          const due = dueAtTake({ end: { kind: "payBack" }, termMs }, openedAt) ?? 0;
          const d: ActiveDatum = {
            state: "active",
            terms: { ...terms, termMs },
            cycle: 0,
            collateralLovelace: 1n,
            openedAt,
            due,
            clock: { repayWindowMs: window, graceMs: grace, noticeMs: 0 },
          };
          const repay = repayWindow(d);
          expect(openedAt).toBeLessThan(due - window);
          expect(repay).toEqual({ from: due - window, to: due + grace });
          expect(claimFrom(d)).toBe(repay?.to);
        },
      ),
    );
  });

  it("SM-G07 a term not longer than the repay window is refused at Take (bad-terms)", async () => {
    const s = new Scenario({ settings: { minDurationMs: 60_000 } });
    const id = await s.create({ termMs: 60_000 });
    expect(
      (await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("bad-terms");
  });
});

describe("NP and EC rows", () => {
  it("NP-05 EC-12 an old borrower cannot repay a later cycle; the current one can", async () => {
    const s = new Scenario();
    s.chain.fund(addresses.other, { lovelace: 2_000_000_000n, [principalUnit]: 500_000_000n });
    const until = T0 + 3_600_000;
    const id = await s.loan({ end: { kind: "keepLending", until } });
    const { due } = await dueOf(s, id);
    s.at(due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    await s.take(id, { by: "other" });
    const later = await dueOf(s, id);
    s.at(later.due - 30_000);
    expect(
      (await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("other"), positionId: id }),
    );
    expect(violations("repay", view, before)).toEqual([]);
    const old = withMint(withMint(view, B(id, 1), 1n), B(id, 0), -1n);
    expect(violations("repay", old, before)).toContain("SM-R03");
  });

  it("NP-10 EC-07 KeepLending with until inside the repay window: before until reposts, after ends", async () => {
    // Take at T0 opens at T0 + 3 min (the TTL), so due = T0 + 8 min; until is 30 s after due.
    const until = T0 + 510_000;
    const opened = async () => {
      const s = new Scenario();
      const id = await s.loan({ end: { kind: "keepLending", until } });
      const { due } = await dueOf(s, id);
      expect(due).toBe(T0 + 480_000);
      return { s, id, due };
    };
    // At the window's start there is time to repost: upper = until - 1.
    const a = await opened();
    a.s.at(a.due - 60_000);
    const repost = await a.s.act("repay", a.id, (ctx) =>
      buildRepay(ctx, { ...a.s.wallet("borrower"), positionId: a.id }),
    );
    expect(repost.view.validTo).toBe(until - 1_000);
    expect(datumOut(repost.view)).toMatchObject({ state: "offer", cycle: 1, expiresAt: until });
    // NP-10: the same repost with upper reaching until must end instead.
    expect(violations("repay", { ...repost.view, validTo: until }, repost.before)).toContain(
      "SM-R06",
    );
    // 30 s before until there is no time to repost: the loan ends (Ended Proceeds).
    const b = await opened();
    b.s.at(until - 30_000);
    const ended = await b.s.act("repay", b.id, (ctx) =>
      buildRepay(ctx, { ...b.s.wallet("borrower"), positionId: b.id }),
    );
    expect(ended.view.validTo).toBeGreaterThanOrEqual(until);
    expect(datumOut(ended.view)).toMatchObject({ state: "ended", holds: "proceeds" });
  });

  it("NP-11 NP-12 a foreign token or a reference script on a continuing output fails", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { view, before } = await s.dry(id, (ctx) =>
      buildSetPayouts(ctx, {
        ...s.wallet("lender"),
        positionId: id,
        rewardsTo: addresses.other,
        proceedsTo: null,
      }),
    );
    expect(violations("setPayouts", view, before)).toEqual([]);
    const foreign = changeValue(view, atLoan, (v) => ({ ...v, [`${"ab".repeat(28)}01`]: 1n }));
    expect(violations("setPayouts", foreign, before)).toContain("NP-11");
    const script = mapOutputs(view, atLoan, (u) => ({
      ...u,
      output: { ...u.output, scriptRef: "4e4d01000033222220051200120011" },
    }));
    expect(violations("setPayouts", script, before)).toContain("NP-12");
  });

  it("NP-18 a price UTxO without the price NFT is never used: Take is refused", async () => {
    const s = new Scenario();
    const id = await s.create();
    const fake = s.chain.fund(deployment.price.address, { lovelace: 5_000_000n });
    s.chain.setPriceUtxo(fake);
    const error = await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(error.code).toBe("not-deployed");
  });

  it("NP-19 a Settings change after Take does not move the loan's repay window", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.setSettings({ repayWindowMs: 3_600_000, graceMs: 3_600_000 });
    s.at(due - 61_000);
    const early = await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(early.retryAt).toBe(due - 60_000);
    s.at(due + 10_000);
    expect(
      (await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("too-late");
  });

  it("EC-01 a stale price: price-stale with retryAt, 'retry in a minute'; passes after the updater runs", async () => {
    const s = new Scenario();
    const id = await s.create();
    s.chain.setPrice({ num: 500_000n, den: 1n, asOf: s.now - devnet.maxPriceAgeMs - 40_000 });
    const stale = await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(stale.code).toBe("price-stale");
    expect(stale.retryAt).toBe(s.now + 60_000);
    expect(errorCopy(stale)).toMatch(/minute/);
    s.chain.setPrice({ num: 500_000n, den: 1n, asOf: s.now + 120_000 });
    expect(
      (await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("price-stale");
    s.freshPrice();
    await s.take(id);
  });

  it("EC-02 a price below min_price or above max_price: price-out-of-bounds", async () => {
    const s = new Scenario();
    const id = await s.create();
    for (const num of [9_999n, 100_000_001n]) {
      s.freshPrice(num);
      const error = await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }));
      expect(error.code).toBe("price-out-of-bounds");
    }
    s.freshPrice(10_000n);
    await s.create();
  });

  it("EC-03 two borrowers race for one offer: the second is refused by the chain, then gone", async () => {
    const s = new Scenario();
    s.chain.fund(addresses.other, { lovelace: 2_000_000_000n });
    const id = await s.create();
    const first = await buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id });
    const second = await buildTake(s.ctx, { ...s.wallet("other"), positionId: id });
    s.chain.apply(first);
    expect(() => {
      s.chain.apply(second);
    }).toThrow(/not live/);
    const error = await refused(buildTake(s.ctx, { ...s.wallet("other"), positionId: id }));
    expect(error.code).toBe("gone");
    expect(errorCopy(error)).toMatch(/someone else/i);
  });

  it("EC-04 repay in the last slot of the window passes; one slot later fails", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    s.at(due - 60_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.validTo).toBe(due + 60_000);
    expect(violations("repay", view, before)).toEqual([]);
    expect(violations("repay", { ...view, validTo: due + 61_000 }, before)).toContain("SM-R02");
  });

  it("EC-10 a withdrawal and a Close in one tx: the whole balance, then deregistration", async () => {
    const s = new Scenario();
    const id = await s.create();
    s.reward(id, 7_000_000n);
    const { view } = await s.act("close", id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(view.withdrawals).toEqual({ [stakeScript(deployment, id).rewardAddress]: 7_000_000n });
    expect(view.certs.map((c) => c.kind)).toEqual(["deregister"]);
  });

  it("EC-11 the lender token moved mid-loan: the new holder withdraws and claims; the old cannot", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.chain.apply(
      await buildTransfer(s.ctx, { ...s.wallet("lender"), unit: L(id), to: addresses.other }),
    );
    s.reward(id, 5_000_000n);
    expect(
      (await refused(buildWithdrawRewards(s.ctx, { ...s.wallet("lender"), positionId: id }))).code,
    ).toBe("not-holder");
    await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("other"), positionId: id }),
    );
    const { due } = await dueOf(s, id);
    s.at(due + 60_000);
    expect(
      (await refused(buildClaimDefault(s.ctx, { ...s.wallet("lender"), positionId: id }))).code,
    ).toBe("not-holder");
    await s.act("claim", id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("other"), positionId: id }),
    );
  });
});
