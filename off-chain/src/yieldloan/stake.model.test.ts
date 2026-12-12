// sdk/stake: the per-position stake script's rules (SM-S01 to SM-S09), the
// negative properties NP-13 to NP-17 and the reward edge cases EC-08, EC-09,
// over the in-memory chain and the validator mirror (test/check.ts).
import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { quantityOf, readStakeAccount } from "./chain.js";
import { cborOf } from "./data.js";
import { YieldLoanError } from "./errors.js";
import { lenderTokenName, stateTokenName } from "./ids.js";
import { payoutTag } from "./codec.js";
import { treasuryShare } from "./money.js";
import { stakeScript } from "./scripts.js";
import { addresses, deployment, POOL, terms } from "./test/fixtures.js";
import { Scenario, violations } from "./test/scenario.js";
import {
  changeValue,
  lovelaceOf,
  mapOutputs,
  withDatum,
  withMint,
  type TxView,
} from "./test/view.js";
import { buildClose, buildCreate, buildRepay, buildTake } from "./tx/position.js";
import { buildDelegatePool, buildDelegateVote, buildWithdrawRewards } from "./tx/stake.js";

const policy = deployment.loan.policyId;
const S = (id: string) => policy + stateTokenName(id);
const L = (id: string) => policy + lenderTokenName(id);

async function refused(promise: Promise<unknown>): Promise<YieldLoanError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof YieldLoanError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

const without = (view: TxView, unit: string): TxView => ({
  ...view,
  inputs: view.inputs.filter((u) => quantityOf(u, unit) === 0n),
  refInputs: view.refInputs.filter((u) => quantityOf(u, unit) === 0n),
});

const treasuryOut = (u: UTxO) => u.output.address === addresses.treasury;

describe("SM-S stake script", () => {
  it("SM-S01 Create registers with this position's lender token minted", async () => {
    const s = new Scenario();
    const id = await s.create();
    expect((await readStakeAccount(s.ctx, id)).registered).toBe(true);
  });

  it("SM-S01 a registration without the lender token minted fails", async () => {
    const s = new Scenario();
    const w = s.wallet("lender");
    const { tx, view } = await s.dry(null, (ctx) =>
      buildCreate(ctx, { ...w, terms, expiresAt: s.now + 600_000, pool: POOL }),
    );
    expect(violations("create", withMint(view, L(tx.positionId), -1n), null)).toContain("SM-S01");
  });

  it("SM-S02 the lender changes the pool", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { view } = await s.act("stake", id, (ctx) =>
      buildDelegatePool(ctx, { ...s.wallet("lender"), positionId: id, pool: POOL }),
    );
    expect(view.certs.map((c) => c.kind)).toEqual(["pool"]);
  });

  it("SM-S02 NP-15 the borrower (or nobody) cannot change the pool", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const error = await refused(
      buildDelegatePool(s.ctx, { ...s.wallet("borrower"), positionId: id, pool: POOL }),
    );
    expect(error.code).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildDelegatePool(ctx, { ...s.wallet("lender"), positionId: id, pool: POOL }),
    );
    expect(violations("stake", without(view, L(id)), before)).toContain("SM-S02");
  });

  it("SM-S03 the current borrower changes the vote (at Take and later)", async () => {
    const s = new Scenario();
    const id = await s.create();
    const take = await s.dry(id, (ctx) =>
      buildTake(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        drep: { alwaysNoConfidence: null },
      }),
    );
    expect(take.view.certs.map((c) => c.kind)).toEqual(["vote"]);
    expect(violations("take", take.view, take.before)).toEqual([]);
    s.chain.apply(take.tx);
    await s.act("stake", id, (ctx) =>
      buildDelegateVote(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        drep: { alwaysAbstain: null },
      }),
    );
  });

  it("SM-S03 NP-14 the lender cannot change the vote; no Active found fails", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const error = await refused(
      buildDelegateVote(s.ctx, {
        ...s.wallet("lender"),
        positionId: id,
        drep: { alwaysAbstain: null },
      }),
    );
    expect(error.code).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildDelegateVote(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        drep: { alwaysAbstain: null },
      }),
    );
    const borrower = before?.units.borrower ?? "";
    expect(violations("stake", without(view, borrower), before)).toContain("SM-S03");
    expect(violations("stake", { ...view, refInputs: [] }, before)).toContain("SM-S03");
  });

  it("SM-S04 Repay burns the borrower token and votes AlwaysAbstain", async () => {
    const s = new Scenario();
    const id = await s.loan({}, { alwaysNoConfidence: null });
    const p = await s.position(id);
    if (p.datum.state !== "active" || p.datum.due === null) throw new Error("not active");
    s.at(p.datum.due - 30_000);
    const { view } = await s.act("repay", id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(JSON.stringify(view.certs[0]?.drep)).toContain("ABSTAIN");
  });

  it("SM-S04 a burn plus a vote to a DRep fails", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const p = await s.position(id);
    if (p.datum.state !== "active" || p.datum.due === null) throw new Error("not active");
    s.at(p.datum.due - 30_000);
    const { view, before } = await s.dry(id, (ctx) =>
      buildRepay(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const toDRep = {
      ...view,
      certs: view.certs.map((c) => ({ ...c, drep: { type: "NO_CONFIDENCE" } })),
    };
    expect(violations("repay", toDRep, before)).toContain("SM-S04");
  });

  it("SM-S05 a combined pool + vote certificate needs both sides", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { view, before } = await s.dry(id, (ctx) =>
      buildDelegateVote(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        drep: { alwaysAbstain: null },
      }),
    );
    const lender = s.chain.holder(L(id));
    if (lender === undefined) throw new Error("no lender token");
    const combined = (v: TxView): TxView => ({
      ...v,
      certs: v.certs.map((c) => ({ ...c, kind: "poolAndVote" as const })),
    });
    expect(
      violations("stake", combined({ ...view, inputs: [...view.inputs, lender] }), before),
    ).toEqual([]);
    expect(violations("stake", combined(view), before)).toContain("SM-S05");
  });

  it("SM-S06 rewards_to = None: the lender withdraws with the position as a reference input", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.reward(id, 30_000_000n);
    const { view } = await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(view.refInputs.some((u) => quantityOf(u, S(id)) === 1n)).toBe(true);
    expect((await readStakeAccount(s.ctx, id)).withdrawable).toBe(0n);
  });

  it("SM-S06 NP-15 no lender token or no position fails; the borrower is not-holder", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.reward(id, 30_000_000n);
    const error = await refused(
      buildWithdrawRewards(s.ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(error.code).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(violations("stake", without(view, L(id)), before)).toContain("SM-S06");
    expect(violations("stake", without(view, S(id)), before)).toContain("SM-S06");
  });

  it("SM-S07 rewards_to = Some(a): anyone withdraws; a gets amount - minimum share, tagged", async () => {
    const s = new Scenario();
    const id = await s.loan({ rewardsTo: addresses.other });
    s.reward(id, 30_000_000n);
    const { view } = await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    const paid = view.outputs.filter((u) => u.output.address === addresses.other).map(lovelaceOf);
    expect(paid).toEqual([27_000_000n]);
  });

  it("SM-S07 NP-13 a short, untagged or other-position payout fails", async () => {
    const s = new Scenario();
    const id = await s.loan({ rewardsTo: addresses.other });
    s.reward(id, 30_000_000n);
    const { view, before } = await s.dry(id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    const payee = (u: UTxO) => u.output.address === addresses.other;
    for (const broken of [
      changeValue(view, payee, (v) => ({ ...v, lovelace: 26_999_999n })),
      mapOutputs(view, payee, (u) => withDatum(u, undefined)),
      mapOutputs(view, payee, (u) => withDatum(u, cborOf(payoutTag("ab".repeat(28))))),
    ]) {
      expect(violations("stake", broken, before)).toContain("SM-S07");
    }
  });

  it("SM-S11 payee and treasury outputs carry only ADA; a foreign token on either fails (review 2)", async () => {
    const s = new Scenario();
    const id = await s.loan({ rewardsTo: addresses.other });
    s.reward(id, 30_000_000n);
    const { view, before } = await s.dry(id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    expect(violations("stake", view, before)).toEqual([]);
    const junk = `${"c0".repeat(28)}6a756e6b`;
    const payee = (u: UTxO) => u.output.address === addresses.other;
    const onPayee = changeValue(view, payee, (v) => ({ ...v, [junk]: 1n }));
    expect(violations("stake", onPayee, before)).toContain("SM-S07");
    const treasury = (u: UTxO) => u.output.address === deployment.treasury;
    const onTreasury = changeValue(view, treasury, (v) => ({ ...v, [junk]: 1n }));
    expect(violations("stake", onTreasury, before)).toContain("SM-S08");
  });

  it("SM-S08 the treasury gets >= ceil(amount × share), tagged with the stake hash", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.reward(id, 50_000_000n);
    const { view } = await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(view.outputs.filter(treasuryOut).map(lovelaceOf)).toEqual([5_000_000n]);
  });

  it("SM-S08 NP-17 no treasury output, 1 lovelace short, untagged or at the wrong address fails", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.reward(id, 50_000_000n);
    const { view, before } = await s.dry(id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    for (const broken of [
      { ...view, outputs: view.outputs.filter((u) => !treasuryOut(u)) },
      changeValue(view, treasuryOut, () => ({ lovelace: 4_999_999n })),
      mapOutputs(view, treasuryOut, (u) => withDatum(u, undefined)),
      mapOutputs(view, treasuryOut, (u) => ({
        ...u,
        output: { ...u.output, address: addresses.keeper },
      })),
      {
        ...view,
        refInputs: view.refInputs.filter((u) => u.output.address !== deployment.settings.address),
      },
    ]) {
      expect(violations("stake", broken, before)).toContain("SM-S08");
    }
  });

  it("SM-S09 Close deregisters with the state token burned", async () => {
    const s = new Scenario();
    const id = await s.create();
    await s.act("close", id, (ctx) => buildClose(ctx, { ...s.wallet("lender"), positionId: id }));
    expect((await readStakeAccount(s.ctx, id)).registered).toBe(false);
  });

  it("SM-S09 NP-16 a deregistration without the burn or without the lender token fails", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(violations("close", withMint(view, S(id), 1n), before)).toContain("SM-S09");
    expect(violations("close", without(view, L(id)), before)).toContain("SM-S09");
  });
});

describe("EC rewards", () => {
  it("EC-08 tiny rewards: the treasury gets the min-ADA floor, the lender side covers it", async () => {
    const s = new Scenario();
    const id = await s.loan({ rewardsTo: addresses.other });
    s.reward(id, 3_000_000n);
    const { view, before } = await s.dry(id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("keeper"), positionId: id }),
    );
    const [treasury] = view.outputs.filter(treasuryOut).map(lovelaceOf);
    // ceil(10%) = 0.3 ADA on chain; the SDK pays at least 1 ADA (min-ADA of a tagged output).
    expect(treasury).toBeGreaterThanOrEqual(1_000_000n);
    expect(treasury).toBeLessThan(1_100_000n);
    expect(
      view.outputs.filter((u) => u.output.address === addresses.other).map(lovelaceOf),
    ).toEqual([2_700_000n]);
    expect(violations("stake", view, before)).toEqual([]);
    expect(treasuryShare(3_000_000n, 1000)).toBe(1_000_000n);
  });

  it("EC-08 EC-09 withdrawing twice: the second withdraws 0 with no treasury output", async () => {
    const s = new Scenario();
    const id = await s.loan();
    s.reward(id, 20_000_000n);
    await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    const { view } = await s.act("stake", id, (ctx) =>
      buildWithdrawRewards(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(Object.values(view.withdrawals)).toEqual([0n]);
    expect(view.outputs.some(treasuryOut)).toBe(false);
    expect(treasuryShare(0n, 1000)).toBe(0n);
  });

  it("EC-09 an unregistered account cannot withdraw (wrong-state)", async () => {
    const s = new Scenario();
    const id = await s.create();
    const account = s.chain.account(stakeScript(deployment, id).rewardAddress);
    account.registered = false;
    const error = await refused(
      buildWithdrawRewards(s.ctx, { ...s.wallet("lender"), positionId: id }),
    );
    expect(error.code).toBe("wrong-state");
  });
});
