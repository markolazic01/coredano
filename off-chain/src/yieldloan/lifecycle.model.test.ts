// sdk/model, part 2: every SM-*, NP-* and EC-* row of STATE_MACHINES.md that
// names sdk/model, one passing and one failing test each. A passing test builds
// the transaction and checks it against the validator mirror (test/check.ts);
// a failing test either sees the builder refuse with the right error code, or
// mutates a built transaction and sees the mirror name the broken rule.
// Split in three files so they run in parallel: this one has Create, Take, Close,
// the price record, Settings and the random walk; lifecycle-loan.model.test.ts has
// Repay, ClaimDefault and GiveNotice; lifecycle-rows.model.test.ts has SetPayouts,
// the general rows and the NP / EC rows. Shared helpers: test/lifecycle.ts.
import fc from "fast-check";
import type { TxPart } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { quantityOf, readPosition } from "./chain.js";
import { parseDatum } from "./data.js";
import { errorCopy, YieldLoanError } from "./errors.js";
import { positionIdOf } from "./ids.js";
import { collateralFor } from "./money.js";
import { NETWORK_PARAMS, settingsFromParams } from "./presets.js";
import { MIN_RESERVE_LOVELACE, priceRecordProblem, settingsProblem } from "./rules.js";
import { positionAddress, rewardAddressOf, stakeScript } from "./scripts.js";
import { decodeProtocolSettings, decodeSettingsDatum } from "./codec.js";
import {
  addresses,
  deployment,
  keys,
  principal,
  principalUnit,
  settings as devnet,
  settingsNft,
  terms,
} from "./test/fixtures.js";
import type { BuiltTx } from "./tx/common.js";
import type { Ctx } from "./types.js";
import { Scenario, T0, violations } from "./test/scenario.js";
import {
  changeValue,
  lovelaceOf,
  mapOutputs,
  withDatum,
  withMint,
  withValue,
  viewOf,
  type TxView,
} from "./test/view.js";
import { adminParts, buildApplyPrice, buildProposePrice } from "./tx/price.js";
import { APPLY_DELAY_MS } from "../deploy/deploy.js";
import { buildApplySettings, buildProposeSettings } from "./tx/settings.js";
import {
  buildClaimDefault,
  buildClose,
  buildCreate,
  buildRepay,
  buildTake,
} from "./tx/position.js";
import {
  policy,
  S,
  L,
  B,
  atLoan,
  loanOut,
  datumOut,
  reDatum,
  withoutInputsHolding,
  refused,
  activeOf,
  dueOf,
  createW,
} from "./test/lifecycle.js";
import type { LoanTerms, Network, PositionDatum } from "./types.js";

describe("SM-C Create", () => {
  it("SM-C01 mints exactly +1 state and +1 lender named for the spent seed", async () => {
    const s = new Scenario();
    const { tx, view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    const id = tx.positionId;
    expect(view.inputs.some((u) => positionIdOf(u.input) === id)).toBe(true);
    expect(view.mint).toEqual({ [S(id)]: 1n, [L(id)]: 1n });
    expect(violations("create", view, null)).toEqual([]);
  });

  it("SM-C01 NP-01 fails with a second state token, another name, or the seed not spent", async () => {
    const s = new Scenario();
    const { tx, view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    const id = tx.positionId;
    expect(violations("create", withMint(view, S(id), 1n), null)).toContain("SM-C01");
    const other = withMint(view, policy + "03" + id, 1n);
    expect(violations("create", other, null)).toContain("SM-C01");
    const noSeed = { ...view, inputs: view.inputs.filter((u) => positionIdOf(u.input) !== id) };
    expect(violations("create", noSeed, null)).toContain("SM-C01");
  });

  it("SM-C02 one Offer at the enterprise address: state + principal + lovelace, cycle 0", async () => {
    const s = new Scenario();
    const id = await s.create();
    const p = await s.position(id);
    expect(p.address).toBe(deployment.loan.address);
    expect(p.datum).toMatchObject({ state: "offer", cycle: 0 });
  });

  it("SM-C02 NP-11 NP-12 fails with extra value, a stake credential, two outputs or a script", async () => {
    const s = new Scenario();
    const { tx, view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    const more = changeValue(view, atLoan, (v) => ({
      ...v,
      [principalUnit]: (v[principalUnit] ?? 0n) + 1n,
    }));
    expect(violations("create", more, null)).toContain("SM-C02");
    const foreign = changeValue(view, atLoan, (v) => ({ ...v, [`${"ab".repeat(28)}01`]: 1n }));
    expect(violations("create", foreign, null)).toContain("NP-11");
    const staked = mapOutputs(view, atLoan, (u) => ({
      ...u,
      output: { ...u.output, address: positionAddress(deployment, tx.positionId, "active") },
    }));
    expect(violations("create", staked, null)).toContain("SM-C02");
    const two = { ...view, outputs: [...view.outputs, loanOut(view)] };
    expect(violations("create", two, null)).toContain("SM-C02");
    const script = mapOutputs(view, atLoan, (u) => ({
      ...u,
      output: { ...u.output, scriptRef: "4e4d01000033222220051200120011" },
    }));
    expect(violations("create", script, null)).toEqual(expect.arrayContaining(["SM-C02", "NP-12"]));
  });

  it("SM-C03 terms at the edges of Settings pass", async () => {
    const s = new Scenario();
    await s.create({ ratioBps: devnet.maxRatioBps, principalAmount: devnet.minPrincipal });
    await s.create({ ratioBps: devnet.minRatioBps, termMs: devnet.maxDurationMs });
  });

  it("SM-C03 terms outside Settings are refused (bad-terms) and flagged by the mirror", async () => {
    const s = new Scenario();
    for (const change of [
      { ratioBps: devnet.maxRatioBps + 1 },
      { ratioBps: devnet.minRatioBps - 1 },
      { principalAmount: devnet.minPrincipal - 1n },
      { termMs: devnet.maxDurationMs + 1 },
      { termMs: devnet.minDurationMs - 1 },
      { minCollateralLovelace: 0n },
      { principal: { ...principal, assetName: "00" } },
      { rewardsTo: deployment.loan.address },
    ] satisfies Partial<LoanTerms>[]) {
      expect((await refused(buildCreate(s.ctx, createW(s, change)))).code).toBe("bad-terms");
    }
    const { view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    const wide = reDatum(view, (d) => ({ ...d, terms: { ...d.terms, ratioBps: 60_000 } }));
    expect(violations("create", wide, null)).toContain("SM-C03");
  });

  it("SM-C04 Settings authentic and not paused", async () => {
    const s = new Scenario();
    s.setSettings({ paused: true });
    expect((await refused(buildCreate(s.ctx, createW(s)))).code).toBe("paused");
    s.setSettings({});
    const { view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    expect(violations("create", { ...view, refInputs: [] }, null)).toContain("SM-C04");
  });

  it("SM-C05 registers this position's stake script, and only fails without it", async () => {
    const s = new Scenario();
    const { tx, view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    const hash = stakeScript(deployment, tx.positionId).hash;
    expect(view.certs).toContainEqual(expect.objectContaining({ kind: "register", hash }));
    const none = { ...view, certs: view.certs.filter((c) => c.kind !== "register") };
    expect(violations("create", none, null)).toContain("SM-C05");
    const other = {
      ...view,
      certs: view.certs.map((c) => (c.kind === "register" ? { ...c, hash: "cd".repeat(28) } : c)),
    };
    expect(violations("create", other, null)).toContain("SM-C05");
  });

  it("SM-C06 the Offer holds at least MIN_RESERVE_LOVELACE, and one lovelace less is flagged", async () => {
    const s = new Scenario();
    const { view } = await s.dry(null, (ctx) => buildCreate(ctx, createW(s)));
    expect(lovelaceOf(loanOut(view))).toBeGreaterThanOrEqual(MIN_RESERVE_LOVELACE);
    expect(violations("create", view, null)).toEqual([]);
    const floor = changeValue(view, atLoan, (v) => ({ ...v, lovelace: MIN_RESERVE_LOVELACE }));
    expect(violations("create", floor, null)).not.toContain("SM-C06");
    const short = changeValue(view, atLoan, (v) => ({ ...v, lovelace: MIN_RESERVE_LOVELACE - 1n }));
    expect(violations("create", short, null)).toContain("SM-C06");
  });

  it("SM-C06 buildTake refuses an offer whose reserve cannot pay for the Ended output (review 2)", async () => {
    const s = new Scenario();
    const id = await s.create();
    const offer = [...s.chain.live.values()].find(
      (u) => atLoan(u) && quantityOf(u, s.stateUnit(id)) === 1n,
    );
    if (offer === undefined) throw new Error("no offer");
    // Between the Offer's own ledger minimum and the Ended output's (the review's fixture).
    s.chain.add({
      ...offer,
      output: {
        ...offer.output,
        amount: offer.output.amount.map((a) =>
          a.unit === "lovelace" ? { ...a, quantity: "1800000" } : a,
        ),
      },
    });
    const error = await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(error.code).toBe("bad-terms");
    expect(error.detail).toMatch(/too little ADA/);
  });
});

describe("SM-T Take", () => {
  it("SM-T01 spends an Offer only: Take on an Active is gone", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const error = await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }));
    expect(error.code).toBe("gone");
    expect(errorCopy(error)).toMatch(/taken/i);
  });

  it("SM-T01 the mirror refuses a Take whose input is not an Offer", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    if (before === null) throw new Error("no position");
    const active = { ...before, datum: { ...datumOut(view) } };
    expect(violations("take", view, active)).toContain("SM-T01");
  });

  it("SM-T02 bounds are finite, upper <= expires_at and upper - lower <= max_validity", async () => {
    const s = new Scenario();
    const id = await s.create({}, { expiresIn: 120_000 });
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.validTo).toBeLessThanOrEqual(T0 + 120_000);
    expect(violations("take", view, before)).toEqual([]);
    for (const broken of [
      { ...view, validTo: T0 + 121_000 },
      { ...view, validFrom: null },
      { ...view, validFrom: (view.validTo ?? 0) - devnet.maxValidityMs - 1_000 },
    ]) {
      expect(violations("take", broken, before)).toContain("SM-T02");
    }
  });

  it("SM-T02 an offer about to expire is refused (expired)", async () => {
    const s = new Scenario();
    const id = await s.create();
    s.advance(550_000);
    expect(
      (await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("expired");
    s.advance(60_000);
    expect(
      (await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("expired");
  });

  it("SM-T03 SM-G05 a paused Settings blocks Take", async () => {
    const s = new Scenario();
    const id = await s.create();
    s.setSettings({ paused: true });
    expect(
      (await refused(buildTake(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("paused");
  });

  it("SM-T03 the mirror refuses a Take without authentic Settings", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(violations("take", { ...view, refInputs: [] }, before)).toContain("SM-T03");
  });

  it("SM-T04 a price exactly max_price_age old at the lower bound passes", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const asOf = s.now - 10_000;
    const edge = {
      ...view,
      validFrom: asOf + devnet.maxPriceAgeMs,
      validTo: asOf + devnet.maxPriceAgeMs + 1_000,
    };
    expect(violations("take", edge, before).filter((x) => x === "SM-T04")).toEqual([]);
  });

  it("SM-T04 stale by 1 ms, a future as_of, no price input or a fake price fail", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const asOf = s.now - 10_000;
    const stale = { ...view, validFrom: asOf + devnet.maxPriceAgeMs + 1 };
    expect(violations("take", stale, before)).toContain("SM-T04");
    expect(violations("take", { ...view, validFrom: asOf - 1 }, before)).toContain("SM-T04");
    const noPrice = {
      ...view,
      refInputs: view.refInputs.filter((u) => u.output.address !== deployment.price.address),
    };
    expect(violations("take", noPrice, before)).toContain("SM-T04");
    const nft = deployment.price.policyId + deployment.price.tokenName;
    const fake = {
      ...view,
      refInputs: view.refInputs.map((u) =>
        quantityOf(u, nft) === 1n ? withValue(u, { lovelace: lovelaceOf(u) }) : u,
      ),
    };
    expect(violations("take", fake, before)).toContain("SM-T04");
  });

  it("SM-T05 collateral = ceil(P × ratio × 1e6 × den / (10000 × num)), never below the floor", async () => {
    const s = new Scenario();
    s.freshPrice(300_001n);
    const id = await s.loan();
    const d = activeOf((await s.position(id)).datum);
    // 100e6 × 30000 × 1e6 / (1e4 × 300001) = 999_996_666.67 → rounded up.
    expect(d.collateralLovelace).toBe(999_996_667n);
    const floored = await s.loan({ minCollateralLovelace: 2_000_000_000n });
    expect(activeOf((await s.position(floored)).datum).collateralLovelace).toBe(2_000_000_000n);
  });

  it("SM-T05 one lovelace less, floor rounding or ignoring the floor fails", async () => {
    const s = new Scenario();
    const id = await s.create({ minCollateralLovelace: 700_000_000n });
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(activeOf(datumOut(view)).collateralLovelace).toBe(700_000_000n);
    for (const collateral of [699_999_999n, 600_000_000n]) {
      const short = reDatum(view, (d) => ({ ...activeOf(d), collateralLovelace: collateral }));
      expect(violations("take", short, before)).toContain("SM-T05");
    }
    expect(collateralFor(terms, { num: 300_001n, den: 1n })).toBe(999_996_667n);
  });

  it("SM-T06 mints exactly the borrower token of the Offer's cycle", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.mint).toEqual({ [B(id, 0)]: 1n });
  });

  it("SM-T06 NP-01 NP-02 no borrower token, another cycle's name, two, or a second state token fail", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const cases = [
      withMint(view, B(id, 0), -1n),
      withMint(withMint(view, B(id, 0), -1n), B(id, 1), 1n),
      withMint(view, B(id, 0), 1n),
      withMint(view, S(id), 1n),
    ];
    for (const broken of cases) expect(violations("take", broken, before)).toContain("SM-T06");
  });

  it("SM-T07 the Active output: staked address, state + collateral + reserve, opened_at = upper, clock copied", async () => {
    const s = new Scenario();
    const id = await s.create();
    const reserve = (await s.position(id)).lovelace;
    const tx = await s.take(id);
    const p = await s.position(id);
    const d = activeOf(p.datum);
    expect(p.address).toBe(positionAddress(deployment, id, "active"));
    expect(p.lovelace).toBe(d.collateralLovelace + reserve);
    expect(d.openedAt).toBe(tx.validTo);
    expect(d.clock).toEqual({
      repayWindowMs: devnet.repayWindowMs,
      graceMs: devnet.graceMs,
      noticeMs: devnet.noticeMs,
    });
  });

  it("SM-T07 enterprise address, short value, another opened_at, due or clock fail", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const cases: TxView[] = [
      mapOutputs(view, atLoan, (u) => ({
        ...u,
        output: { ...u.output, address: deployment.loan.address },
      })),
      changeValue(view, atLoan, (v) => ({ ...v, lovelace: (v.lovelace ?? 0n) - 1n })),
      reDatum(view, (d) => ({ ...activeOf(d), openedAt: activeOf(d).openedAt - 1 })),
      reDatum(view, (d) => ({ ...activeOf(d), due: (activeOf(d).due ?? 0) + 1 })),
      reDatum(view, (d) => ({ ...activeOf(d), clock: { ...activeOf(d).clock, graceMs: 1 } })),
      reDatum(view, (d) => ({ ...activeOf(d), cycle: 1 })),
    ];
    for (const broken of cases) expect(violations("take", broken, before)).toContain("SM-T07");
  });

  it("SM-T08 a fee > 0 pays the treasury, tagged with the id", async () => {
    const s = new Scenario({ settings: { feeFixedPpm: 10_000 } });
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    const fee = view.outputs.find((u) => u.output.address === addresses.treasury);
    expect(fee === undefined ? 0n : quantityOf(fee, principalUnit)).toBe(1_000_000n);
    expect(violations("take", view, before)).toEqual([]);
    const none = { ...view, outputs: view.outputs.filter((u) => u !== fee) };
    expect(violations("take", none, before)).toContain("SM-T08");
    const untagged = mapOutputs(
      view,
      (u) => u === fee,
      (u) => withDatum(u, undefined),
    );
    expect(violations("take", untagged, before)).toContain("SM-T08");
  });

  it("SM-T08 with the preset fee 0 there is no treasury output", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view } = await s.dry(id, (ctx) =>
      buildTake(ctx, { ...s.wallet("borrower"), positionId: id }),
    );
    expect(view.outputs.some((u) => u.output.address === addresses.treasury)).toBe(false);
  });

  it("SM-T09 the principal and the borrower token may go to a third address", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view } = await s.act("take", id, (ctx) =>
      buildTake(ctx, {
        ...s.wallet("borrower"),
        positionId: id,
        principalTo: addresses.other,
        borrowerTokenTo: addresses.other,
      }),
    );
    const out = view.outputs.find((u) => u.output.address === addresses.other);
    expect(out === undefined ? 0n : quantityOf(out, principalUnit)).toBe(terms.principalAmount);
    expect(s.chain.holder(B(id, 0))?.output.address).toBe(addresses.other);
  });
});

describe("SM-X Close", () => {
  it("SM-X01 Close on an Active is wrong-state", async () => {
    const s = new Scenario();
    const id = await s.loan();
    expect((await refused(buildClose(s.ctx, { ...s.wallet("lender"), positionId: id }))).code).toBe(
      "wrong-state",
    );
  });

  it("SM-X01 the mirror refuses a Close of an Active", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view, before } = await s.dry(id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    if (before === null) throw new Error("no position");
    expect(violations("close", view, before)).toEqual([]);
    const active: PositionDatum = {
      state: "active",
      terms,
      cycle: 0,
      collateralLovelace: 1n,
      openedAt: T0,
      due: null,
      clock: { repayWindowMs: 1, graceMs: 1, noticeMs: 1 },
    };
    expect(violations("close", view, { ...before, datum: active })).toContain("SM-X01");
  });

  it("SM-X02 SM-X03 SM-X04 burns both tokens, deregisters, and everything may go to a third address", async () => {
    const s = new Scenario();
    const id = await s.create();
    const { view } = await s.act("close", id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id, to: addresses.other }),
    );
    expect(view.mint).toEqual({ [S(id)]: -1n, [L(id)]: -1n });
    const out = view.outputs.find((u) => u.output.address === addresses.other);
    expect(out === undefined ? 0n : quantityOf(out, principalUnit)).toBe(terms.principalAmount);
    expect(await readPosition(s.ctx, id)).toBeNull();
  });

  it("SM-X02 SM-X03 no lender token, the state token kept, one burn only, or no deregistration fail", async () => {
    const s = new Scenario();
    const id = await s.create();
    expect(
      (await refused(buildClose(s.ctx, { ...s.wallet("borrower"), positionId: id }))).code,
    ).toBe("not-holder");
    const { view, before } = await s.dry(id, (ctx) =>
      buildClose(ctx, { ...s.wallet("lender"), positionId: id }),
    );
    for (const broken of [
      withoutInputsHolding(view, L(id)),
      withMint(view, S(id), 1n),
      withMint(view, L(id), 1n),
    ]) {
      expect(violations("close", broken, before)).toContain("SM-X02");
    }
    expect(violations("close", { ...view, certs: [] }, before)).toContain("SM-X03");
  });
});

describe("SM-PR price record", () => {
  it("SM-PR01 a record with num > 0, den > 0 and as_of >= 0 is admitted", () => {
    expect(priceRecordProblem({ num: 1n, den: 1n, asOf: 0 })).toBeNull();
  });

  it("SM-PR01 zero or negative values are refused, by the rule and by propose", async () => {
    for (const bad of [
      { num: 0n, den: 1n, asOf: 0 },
      { num: 1n, den: 0n, asOf: 0 },
      { num: -1n, den: 1n, asOf: 0 },
      { num: 1n, den: 1n, asOf: -1 },
    ]) {
      expect(priceRecordProblem(bad)).not.toBeNull();
    }
    const s = new Scenario();
    const error = await refused(
      buildProposePrice(s.ctx, {
        ...s.wallet("keeper"),
        record: { num: 0n, den: 1n, asOf: 1 },
        signers: [keys.admin],
      }),
    );
    expect(error.code).toBe("bad-terms");
  });

  it("SM-PR02 propose and apply carry the admin withdraw-zero and its signer", async () => {
    const s = new Scenario();
    const tx = await buildProposePrice(s.ctx, {
      ...s.wallet("keeper"),
      record: { num: 450_000n, den: 1n, asOf: s.now - 1_000 },
      signers: [keys.admin],
    });
    const view = viewOf(tx);
    expect(view.withdrawals).toEqual({ [deployment.admin.rewardAddress]: 0n });
    expect(view.signers).toEqual([keys.admin]);
  });

  it("SM-PR05 the price record is approved by its own admin, Settings by the protocol admin (review 2)", () => {
    const priceAdmin = {
      ...deployment.admin,
      scriptHash: "ab".repeat(28),
      rewardAddress: rewardAddressOf("ab".repeat(28)),
      members: ["cd".repeat(28)],
    };
    const ctx = { ...new Scenario().ctx, deployment: { ...deployment, priceAdmin } };
    const withdrawalOf = (parts: TxPart[]) =>
      (parts.find((p) => p.kind === "withdrawal") as unknown as { rewardAddress: string })
        .rewardAddress;
    expect(withdrawalOf(adminParts(ctx, priceAdmin.members, "price"))).toBe(
      priceAdmin.rewardAddress,
    );
    expect(withdrawalOf(adminParts(ctx, [keys.admin], "settings"))).toBe(
      deployment.admin.rewardAddress,
    );
    // A deployment from before review 2 has no priceAdmin: the protocol admin governs both.
    expect(withdrawalOf(adminParts(new Scenario().ctx, [keys.admin], "price"))).toBe(
      deployment.admin.rewardAddress,
    );
  });

  it("SM-PR05 testnet deploys apply Settings and price changes after a delay; the devnet at once", () => {
    for (const network of ["preview", "preprod"] as const) {
      expect(APPLY_DELAY_MS[network].settings).toBeGreaterThanOrEqual(86_400_000);
      expect(APPLY_DELAY_MS[network].price).toBeGreaterThan(0);
      // The price must still be fresh when its proposal applies.
      expect(APPLY_DELAY_MS[network].price).toBeLessThan(NETWORK_PARAMS[network].maxPriceAgeMs);
    }
    expect(APPLY_DELAY_MS.devnet).toEqual({ settings: 0, price: 0 });
  });

  it("SM-PR02 too few signers, apply early, or apply with nothing pending are refused", async () => {
    const s = new Scenario();
    const w = s.wallet("keeper");
    expect(
      (
        await refused(
          buildProposePrice(s.ctx, { ...w, record: { num: 2n, den: 1n, asOf: 1 }, signers: [] }),
        )
      ).code,
    ).toBe("bad-terms");
    expect((await refused(buildApplyPrice(s.ctx, { ...w, signers: [keys.admin] }))).code).toBe(
      "wrong-state",
    );
    s.chain.setPrice(
      { num: 500_000n, den: 1n, asOf: s.now - 1 },
      { num: 2n, den: 1n, asOf: s.now },
      s.now + 60_000,
    );
    const early = await refused(
      buildApplyPrice(s.ctx, { ...s.wallet("keeper"), signers: [keys.admin] }),
    );
    expect(early.code).toBe("too-early");
    expect(early.retryAt).toBe(s.now + 60_000);
  });

  it("SM-PR02 a record holding little ADA is topped up to the proposal's min-ADA (regression)", async () => {
    const s = new Scenario();
    const unit = deployment.price.policyId + deployment.price.tokenName;
    const [real] = s.chain.utxosAt(deployment.price.address);
    if (real === undefined) throw new Error("no price record");
    s.chain.setPriceUtxo(withValue(real, { lovelace: 1_224_040n, [unit]: 1n }));
    const tx = await buildProposePrice(s.ctx, {
      ...s.wallet("keeper"),
      record: { num: 450_000n, den: 1n, asOf: s.now - 1_000 },
      signers: [keys.admin],
    });
    const out = viewOf(tx).outputs.find((u) => u.output.address === deployment.price.address);
    expect(out === undefined ? 0n : lovelaceOf(out)).toBeGreaterThan(1_224_040n);
    expect(out === undefined ? 0n : quantityOf(out, unit)).toBe(1n);
  });

  it("SM-ST03 the devnet, preview and preprod presets are admissible", () => {
    for (const net of ["devnet", "preview", "preprod"] satisfies Network[]) {
      const value = settingsFromParams(NETWORK_PARAMS[net], {
        principal,
        priceNft: { policyId: deployment.price.policyId, assetName: deployment.price.tokenName },
        treasuryAddress: addresses.treasury,
      });
      expect(settingsProblem(value), net).toBeNull();
    }
  });

  it("SM-ST03 a preset broken by one is refused", () => {
    const value = settingsFromParams(
      { ...NETWORK_PARAMS.devnet, minRatioBps: 9_999 },
      {
        principal,
        priceNft: { policyId: deployment.price.policyId, assetName: deployment.price.tokenName },
        treasuryAddress: addresses.treasury,
      },
    );
    expect(settingsProblem(value)).not.toBeNull();
  });
});

describe("SM-ST02 Settings propose and apply (UC10, IR-3)", () => {
  const withScript = (s: Scenario): Ctx => s.ctx;
  /** A deployment file from before IR-3, without the Settings reference script. */
  const withoutScript = (s: Scenario): Ctx => {
    const { scriptHash, address, policyId, tokenName } = deployment.settings;
    return {
      ...s.ctx,
      deployment: { ...deployment, settings: { scriptHash, address, policyId, tokenName } },
    };
  };
  const settingsUnit = settingsNft.policyId + settingsNft.assetName;
  const settingsOut = (tx: BuiltTx) =>
    viewOf(tx).outputs.find((u) => u.output.address === deployment.settings.address);
  const datumOut = (tx: BuiltTx) => {
    const out = settingsOut(tx);
    if (out?.output.plutusData === undefined) throw new Error("no Settings output");
    return decodeSettingsDatum(parseDatum(out.output.plutusData));
  };

  it("SM-ST02 propose pause carries the admin withdraw-zero and its signer, keeps current", async () => {
    const s = new Scenario();
    const tx = await buildProposeSettings(withScript(s), {
      ...s.wallet("keeper"),
      settings: { ...devnet, paused: true },
      signers: [keys.admin],
    });
    const view = viewOf(tx);
    expect(view.withdrawals).toEqual({ [deployment.admin.rewardAddress]: 0n });
    expect(view.signers).toEqual([keys.admin]);
    const d = datumOut(tx);
    expect(decodeProtocolSettings(d.current).paused).toBe(false);
    expect(d.next === null ? null : decodeProtocolSettings(d.next).paused).toBe(true);
    expect(d.nextApply).not.toBeNull();
    const out = settingsOut(tx);
    expect(out === undefined ? 0n : quantityOf(out, settingsUnit)).toBe(1n);
  });

  it("SM-ST02 SM-ST01 an inadmissible value, no change, too few signers or no script are refused", async () => {
    const s = new Scenario();
    const w = s.wallet("keeper");
    const ctx = withScript(s);
    for (const [settings, signers] of [
      [{ ...devnet, repayWindowMs: 1 }, [keys.admin]],
      [devnet, [keys.admin]],
      [{ ...devnet, paused: true }, []],
    ] as const) {
      expect(
        (await refused(buildProposeSettings(ctx, { ...w, settings, signers: [...signers] }))).code,
      ).toBe("bad-terms");
    }
    expect(
      (
        await refused(
          buildProposeSettings(withoutScript(s), {
            ...w,
            settings: { ...devnet, paused: true },
            signers: [keys.admin],
          }),
        )
      ).code,
    ).toBe("not-deployed");
  });

  it("SM-ST02 apply: nothing pending and too early are refused; at next_apply current becomes next", async () => {
    const s = new Scenario();
    const ctx = withScript(s);
    const w = { ...s.wallet("keeper"), signers: [keys.admin] };
    expect((await refused(buildApplySettings(ctx, w))).code).toBe("wrong-state");
    s.chain.setSettings(devnet, { ...devnet, paused: true }, s.now + 60_000);
    const early = await refused(buildApplySettings(ctx, w));
    expect(early.code).toBe("too-early");
    expect(early.retryAt).toBe(s.now + 60_000);
    s.at(s.now + 61_000);
    const tx = await buildApplySettings(withScript(s), {
      ...s.wallet("keeper"),
      signers: [keys.admin],
    });
    const d = datumOut(tx);
    expect(decodeProtocolSettings(d.current).paused).toBe(true);
    expect(d.next).toBeNull();
    expect(d.nextApply).toBeNull();
  });
});

describe("sdk/model random walk", () => {
  it("SM-R02 SM-D01 the builders agree with the clock model at any time around due", async () => {
    const s = new Scenario();
    const id = await s.loan();
    const { due } = await dueOf(s, id);
    const start = s.now;
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -200, max: 200 }), async (seconds) => {
        s.chain.now = start;
        s.at(Math.max(start, due + seconds * 1_000));
        const now = s.now;
        // The model: repay from due - window (built from at most LAG earlier) while at least the
        // submit margin is left before due + grace; claim from due + grace.
        const repay =
          now < due - 60_000 ? "too-early" : due + 60_000 - now < 60_000 ? "too-late" : "ok";
        const claim = now < due + 60_000 ? "too-early" : "ok";
        const got = async (p: Promise<unknown>) =>
          p.then(
            () => "ok",
            (e: unknown) => (e instanceof YieldLoanError ? e.code : "throw"),
          );
        expect(await got(buildRepay(s.ctx, { ...s.wallet("borrower"), positionId: id }))).toBe(
          repay,
        );
        expect(await got(buildClaimDefault(s.ctx, { ...s.wallet("lender"), positionId: id }))).toBe(
          claim,
        );
      }),
      { numRuns: 40 },
    );
  });
});
