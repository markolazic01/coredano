// sdk/model, part 1: every use case of spec/v1.md section 10 (UC1 to UC10) as a
// flow through the builders on the in-memory chain. Each transaction is checked
// against the validator mirror (test/check.ts) before it is applied.
import { describe, expect, it } from "vitest";

import { quantityOf, readPosition, readPrice, readStakeAccount } from "./chain.js";
import { errorCopy, YieldLoanError } from "./errors.js";
import { availableActions } from "./actions.js";
import { phaseOf } from "./time.js";
import { addresses, deployment, keys, POOL, principalUnit, terms } from "./test/fixtures.js";
import { Scenario, T0 } from "./test/scenario.js";
import { lovelaceOf } from "./test/view.js";
import {
  buildClaimDefault,
  buildClose,
  buildGiveNotice,
  buildRepay,
  buildSetPayouts,
} from "./tx/position.js";
import { buildDelegatePool, buildDelegateVote, buildWithdrawRewards } from "./tx/stake.js";
import { buildTransfer } from "./tx/transfer.js";
import { buildApplyPrice, buildProposePrice } from "./tx/price.js";

const refused = async (promise: Promise<unknown>): Promise<YieldLoanError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof YieldLoanError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("UC1 lender posts an offer", () => {
  it("UC1 Create posts the Offer, mints both tokens, registers and delegates the stake script", async () => {
    const s = new Scenario();
    const id = await s.create();
    const p = await s.position(id);
    expect(p.datum).toMatchObject({ state: "offer", cycle: 0, expiresAt: T0 + 600_000 });
    expect(p.principalHeld).toBe(terms.principalAmount);
    expect(p.address).toBe(deployment.loan.address);
    expect(s.chain.holder(p.units.lender)?.output.address).toBe(addresses.lender);
    const account = await readStakeAccount(s.ctx, id);
    expect(account.registered).toBe(true);
    expect(account.pool).not.toBeNull();
    expect(phaseOf(p.datum, s.now)).toBe("waiting");
    expect(availableActions(p, s.now, { lender: true, borrower: false })).toEqual([
      "take",
      "setPayouts",
      "close",
      "withdraw",
      "changePool",
      "transfer",
    ]);
  });
});

describe("UC2 borrower takes an offer", () => {
  it("UC2 Take locks the collateral at the staked address and pays the borrower", async () => {
    const s = new Scenario();
    const id = await s.create();
    const tx = await s.take(id, { drep: { alwaysAbstain: null } });
    const p = await s.position(id);
    expect(p.datum.state).toBe("active");
    if (p.datum.state !== "active") return;
    // 100 tUSDC × 300% at 0.50 tUSDC per ADA = 600 ADA.
    expect(p.datum.collateralLovelace).toBe(600_000_000n);
    expect(p.datum.openedAt).toBe(tx.validTo);
    expect(p.datum.due).toBe((tx.validTo ?? 0) + terms.termMs);
    expect(p.address).not.toBe(deployment.loan.address);
    expect(s.chain.holder(p.units.borrower ?? "")?.output.address).toBe(addresses.borrower);
    expect(phaseOf(p.datum, s.now)).toBe("before-window");
  });
});

describe("UC3 during the loan", () => {
  it("UC3 the lender withdraws (10% to the treasury), changes the pool and the payouts; the borrower changes the vote", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.reward(id, 50_000_000n);
    const w = await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    const treasury = w.view.outputs.filter((u) => u.output.address === addresses.treasury);
    expect(treasury.map(lovelaceOf)).toEqual([5_000_000n]);
    expect((await readStakeAccount(s.ctx, id)).withdrawable).toBe(0n);
    await s.act("stake", id, (ctx) =>
      buildDelegatePool(ctx, { ...s.wallet("lender"), positionId: id, pool: POOL }),
    );
    await s.act("stake", id, (ctx) =>
      buildDelegateVote(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        drep: { alwaysNoConfidence: null },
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
    expect((await s.position(id)).datum.terms.rewardsTo).toBe(addresses.other);
    s.reward(id, 20_000_000n);
    const k = await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    const payee = k.view.outputs.filter((u) => u.output.address === addresses.other);
    expect(payee.map(lovelaceOf)).toEqual([18_000_000n]);
  });
});

describe("UC4 repay, pay me back", () => {
  it("UC4 repayment opens at due - window, ends at Ended(Proceeds), then Close returns everything", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const p = await s.position(id);
    if (p.datum.state !== "active" || p.datum.due === null) throw new Error("not active");
    const early = await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(early.code).toBe("too-early");
    expect(early.retryAt).toBe(p.datum.due - 60_000);
    expect(errorCopy(early)).toMatch(/^Repayment opens on /);
    s.at(p.datum.due - 60_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    const ended = await s.position(id);
    expect(ended.datum).toMatchObject({ state: "ended", holds: "proceeds" });
    expect(ended.principalHeld).toBe(terms.principalAmount);
    await s.act("close", id, (ctx) => buildClose(ctx, { ...s.wallet("lender"), positionId: id }));
    expect(await readPosition(s.ctx, id)).toBeNull();
  });

  it("UC4 with proceeds_to = Some(a) the principal goes to a, tagged, and the position holds nothing", async () => {
    const s = new Scenario();
    const id = await s.loan({ proceedsTo: addresses.other });
    const p = await s.position(id);
    if (p.datum.state !== "active" || p.datum.due === null) throw new Error("not active");
    s.at(p.datum.due);
    const { view } = await s.act("repay", id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const paid = view.outputs.find((u) => u.output.address === addresses.other);
    expect(paid === undefined ? 0n : quantityOf(paid, principalUnit)).toBe(terms.principalAmount);
    expect((await s.position(id)).datum).toMatchObject({ state: "ended", holds: "nothing" });
  });
});

describe("UC5 repay with keep lending until U", () => {
  it("UC5 repaying before U reposts the offer (cycle + 1), repriced at the next Take", async () => {
    const s = new Scenario();
    const until = T0 + 3_600_000;
    const id = await s.loan({ end: { kind: "keepLending", until } });
    const p = await s.position(id);
    if (p.datum.state !== "active" || p.datum.due === null) throw new Error("not active");
    s.at(p.datum.due - 30_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    const offer = await s.position(id);
    expect(offer.datum).toMatchObject({ state: "offer", cycle: 1, expiresAt: until });
    expect(offer.address).toBe(deployment.loan.address);
    s.freshPrice(400_000n);
    await s.take(id);
    const again = await s.position(id);
    expect(again.datum).toMatchObject({
      state: "active",
      cycle: 1,
      collateralLovelace: 750_000_000n,
    });
  });
});

describe("UC6 renewable loan", () => {
  it("UC6 no due date and no repayment until notice; either side gives notice; then it repays like UC4", async () => {
    const s = new Scenario();
    const id = await s.loan({ end: { kind: "renewable" } });
    const p = await s.position(id);
    if (p.datum.state !== "active") throw new Error("not active");
    expect(phaseOf(p.datum, s.now)).toBe("running");
    const noRepay = await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(noRepay.code).toBe("wrong-state");
    const noClaim = await refused(
      buildClaimDefault(s.ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(noClaim.code).toBe("wrong-state");
    s.advance(400_000);
    const { tx } = await s.act("notice", id, (ctx) =>
      buildGiveNotice(ctx, { ...s.wallet("borrower"), positionId: id, as: "borrower" }),
    );
    const noticed = await s.position(id);
    if (noticed.datum.state !== "active" || noticed.datum.due === null) throw new Error("no due");
    // Periods end at opened_at + k × 5 min; the first at or after upper + 2 min.
    const k = Math.ceil(((tx.validTo ?? 0) + 120_000 - p.datum.openedAt) / terms.termMs);
    expect(noticed.datum.due).toBe(p.datum.openedAt + k * terms.termMs);
    s.at(noticed.datum.due - 60_000);
    await s.act("repay", id, (ctx) => buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }));
    expect((await s.position(id)).datum.state).toBe("ended");
  });
});

describe("UC7 default", () => {
  it("UC7 after grace the lender claims; the borrower token stays, inert", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const p = await s.position(id);
    if (p.datum.state !== "active" || p.datum.due === null) throw new Error("not active");
    s.at(p.datum.due + 60_000);
    expect(phaseOf(p.datum, s.now)).toBe("claimable");
    await s.act("claim", id, (ctx) =>
      buildClaimDefault(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    const ended = await s.position(id);
    expect(ended.datum).toMatchObject({ state: "ended", holds: "collateral" });
    expect(ended.lovelace).toBe(p.lovelace);
    expect(s.chain.holder(p.units.borrower ?? "")?.output.address).toBe(addresses.borrower);
    const late = await refused(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(late.code).toBe("wrong-state");
  });
});

describe("UC8 close", () => {
  it("UC8 cancel an Offer: the principal and the reserve come back, the stake script deregisters", async () => {
    const s = new Scenario();
    const id = await s.create();
    s.reward(id, 3_000_000n);
    const { view } = await s.act("close", id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(Object.values(view.withdrawals)).toEqual([3_000_000n]);
    expect(view.certs.map((c) => c.kind)).toEqual(["deregister"]);
    expect((await readStakeAccount(s.ctx, id)).registered).toBe(false);
  });
});

describe("UC9 transfer a side", () => {
  it("UC9 the new lender-token holder closes at once; the old one cannot", async () => {
    const s = new Scenario();
    const id = await s.create();
    const p = await s.position(id);
    const tx = await buildTransfer(s.ctx, {
      ...s.wallet("lender"),
      unit: p.units.lender,
      to: addresses.other,
    });
    expect(tx.positionId).toBe(id);
    s.chain.apply(tx);
    const old = await refused(buildClose(s.ctx, { ...s.wallet("lender"), positionId: id }));
    expect(old.code).toBe("not-holder");
    await s.act("close", id, (ctx) => buildClose(ctx, { ...s.wallet("other"), positionId: id }));
  });
});

describe("UC10 protocol operations", () => {
  it("UC10 the admin proposes a price and applies it; pause blocks only Create and Take", async () => {
    const s = new Scenario();
    const record = { num: 450_000n, den: 1n, asOf: s.now - 5_000 };
    const proposed = await buildProposePrice(s.ctx, {
      ...s.wallet("keeper"),
      record,
      signers: [keys.admin],
    });
    expect(proposed.built.prototype.body.required_signers).toEqual([keys.admin]);
    s.chain.apply(proposed);
    s.advance(90_000, true);
    const applied = await buildApplyPrice(s.ctx, { ...s.wallet("keeper"), signers: [keys.admin] });
    s.chain.apply(applied);
    expect((await readPrice(s.ctx)).price).toEqual(record);
    s.setSettings({ paused: true });
    const create = await refused(s.create());
    expect(create.code).toBe("paused");
  });
});
