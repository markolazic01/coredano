// dn/flows: the v1 use cases on a Yaci devnet, through the SDK. Each step is
// built by the builders, signed by a fresh wallet, submitted to the node and
// checked on chain. It deploys the blueprint named by YIELDLOAN_BLUEPRINT (or
// blueprint/plutus.json), so with the real validators every step is judged by
// the real rules. Slot edges (EC-04, EC-05) and single-side certificates are
// also tried one slot or one token off, and must be refused (harness.ts).
//
// Needs CARDANO_NETWORK=devnet, INDEXER_URL, YACI_ADMIN_URL and a
// DEPLOYER_MNEMONIC (a fresh one is fine: the faucet funds it). Takes ~15 min.
import { certificate, output } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { fetchAdaUsd, updatePriceOnce, type FetchJson } from "../../src/deploy/price.js";
import { TUSDC } from "../../src/deploy/deploy.js";
import { payoutTag, treasuryTag } from "../../src/yieldloan/codec.js";
import { cborOf } from "../../src/yieldloan/data.js";
import {
  buildApplySettings,
  buildClaimDefault,
  buildClose,
  buildCreate,
  buildDelegatePool,
  buildDelegateVote,
  buildGiveNotice,
  buildProposeSettings,
  buildRepay,
  buildSetPayouts,
  buildTake,
  buildTransfer,
  buildWithdrawRewards,
  readPosition,
  readPrice,
  readSettings,
  readSettingsProposal,
  readStakeAccount,
  type ActiveDatum,
  type Ctx,
  type LoanTerms,
  type YieldLoanError,
} from "../../src/yieldloan/index.js";
import { stakeScript } from "../../src/yieldloan/scripts.js";
import { noticeDue } from "../../src/yieldloan/time.js";
import { stakeWitness } from "../../src/yieldloan/tx/stake.js";
import {
  ADA,
  byKind,
  change,
  devnetUp,
  Devnet,
  keySpend,
  lyingSettings,
  rejection,
  sleep,
  slotOf,
  until,
  valueOf,
  withSlots,
  type Party,
} from "./harness.js";

/** The SDK's refusal code, or null when it builds. */
const sdkCode = (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => null,
    (e: unknown) => (e as YieldLoanError).code,
  );

describe.skipIf(!devnetUp)("dn/flows", () => {
  const net = new Devnet();
  let lender: Party;
  let borrower: Party;
  let stranger: Party;
  let payee: Party;
  /** A small loan with `rewards_to = Some(payee)`, opened first so rewards accrue (SM-S07). */
  let small: string;

  const terms = (c: Partial<LoanTerms> = {}) => net.terms(c);

  async function create(c: Partial<LoanTerms> = {}, expiresIn = 3_600_000): Promise<string> {
    const tx = await buildCreate(net.ctx, {
      ...(await net.input(lender)),
      terms: terms(c),
      expiresAt: Date.now() + expiresIn,
      pool: net.pool,
    });
    await net.send(lender, tx);
    return tx.positionId;
  }

  async function take(id: string, by: Party = borrower, to?: string): Promise<ActiveDatum> {
    await net.send(
      by,
      await buildTake(net.ctx, {
        ...(await net.input(by)),
        positionId: id,
        ...(to === undefined ? {} : { principalTo: to, borrowerTokenTo: to }),
      }),
    );
    const p = await readPosition(net.ctx, id);
    if (p?.datum.state !== "active") throw new Error("not active");
    return p.datum;
  }

  const dueOf = (d: ActiveDatum): number => {
    if (d.due === null) throw new Error("no due date");
    return d.due;
  };

  const usdcAt = async (address: string): Promise<bigint> => {
    const unit = net.deployment.principal.policyId + net.deployment.principal.assetName;
    let total = 0n;
    for (const u of await net.deployer.provider.fetchAddressUTxOs(address))
      for (const a of u.output.amount) if (a.unit === unit) total += BigInt(a.quantity);
    return total;
  };

  beforeAll(async () => {
    await net.setUp();
    lender = await net.party(1_000n * ADA, 300n * ADA);
    borrower = await net.party(0n, 4_000n * ADA);
    stranger = await net.party(0n, 100n * ADA);
    payee = await net.party(0n, 5n * ADA);
    small = await create({
      principalAmount: 10n * ADA,
      termMs: 3_600_000,
      rewardsTo: payee.address,
    });
    await take(small);
  });

  it("UC1 UC2 UC3 UC4 UC8 SM-S02 SM-S03 SM-S05 EC-04 EC-09 SM-X04 create, take, during the loan, repay, close", async () => {
    const id = await create();
    expect((await readPosition(net.ctx, id))?.datum.state).toBe("offer");
    expect((await readStakeAccount(net.ctx, id)).registered).toBe(true);
    const active = await take(id);
    // 100 tUSDC × 300% at 0.50 = 600 ADA.
    expect(active.collateralLovelace).toBe(600n * ADA);
    const due = dueOf(active);

    // UC3 first: payouts must change before the repay window opens (SM-P04).
    await net.send(
      lender,
      await buildSetPayouts(net.ctx, {
        ...(await net.input(lender)),
        positionId: id,
        rewardsTo: lender.address,
        proceedsTo: null,
      }),
    );
    // A 0 withdrawal (EC-09), pool and vote changes.
    await net.send(
      lender,
      await buildWithdrawRewards(net.ctx, { ...(await net.input(lender)), positionId: id }),
    );
    await net.send(
      lender,
      await buildDelegatePool(net.ctx, {
        ...(await net.input(lender)),
        positionId: id,
        pool: net.pool,
      }),
    );
    await net.send(
      borrower,
      await buildDelegateVote(net.ctx, {
        ...(await net.input(borrower)),
        positionId: id,
        drep: { alwaysNoConfidence: null },
      }),
    );

    // SM-S05: one combined pool + vote certificate needs both tokens.
    const combined = async (ctx: Ctx, withBorrower: boolean) => {
      const pool = await buildDelegatePool(ctx, {
        ...(await net.input(lender)),
        positionId: id,
        pool: net.pool,
      });
      const { script, witness } = stakeWitness(ctx, id, "certify");
      // The borrower side's half: its token, and the position it reads the cycle from.
      const vote =
        (
          await buildDelegateVote(ctx, {
            ...(await net.input(borrower)),
            positionId: id,
            drep: { alwaysAbstain: null },
          })
        ).parts ?? [];
      const borrowerSide = vote.filter((p) => keySpend(p) || p.kind === "referenceInput");
      expect(borrowerSide).toHaveLength(2);
      // The lender pays; the borrower's token UTxO (and the ADA in it) goes back to the borrower.
      const unit = (await readPosition(ctx, id))?.units.borrower ?? "";
      const held = (await net.input(borrower)).walletUtxos.find((u) =>
        u.output.amount.some((a) => a.unit === unit),
      );
      if (held === undefined) throw new Error("the borrower has no borrower token");
      borrowerSide.push(
        output({ address: borrower.address, value: valueOf(held), label: "borrower back" }),
      );
      const parts = change(pool.parts ?? [], byKind("certificate"), () =>
        certificate.stakeAndVoteDelegation({
          stake: script.rewardAddress,
          pool: net.pool,
          drep: "alwaysAbstain",
          witness,
        }),
      );
      return {
        payer: lender,
        w: await net.input(lender),
        parts: withBorrower ? [...parts, ...borrowerSide] : parts,
        cosigners: withBorrower ? [borrower] : [],
      };
    };
    await net.refusedTwice((ctx) => combined(ctx, false));
    await net.accepted(await combined(net.nodeCtx, true));
    // The devnet indexer does not report an account's DRep, so acceptance by the node is the check.
    expect((await readStakeAccount(net.ctx, id)).registered).toBe(true);

    // UC4 near the window's end: the devnet's forecast horizon is 30 s (ranges are at most 20 s
    // wide), so only then can the range end at the last slot (EC-04); one slot more fails.
    const last = due + active.clock.graceMs;
    await until(last - 19_000);
    // Built first, once per judge (the node judge needs declared budgets): the builder refuses
    // within the 10 s submit margin, and the two refusals below take seconds. The honest
    // transaction stays valid until `last`.
    const input = { ...(await net.input(borrower)), positionId: id };
    const [honest, declared] = await Promise.all([
      buildRepay(net.ctx, input),
      buildRepay(net.nodeCtx, input),
    ]);
    expect(honest.validTo).toBe(last);
    const oneSlotLate = (built: typeof honest) => {
      const parts = built.parts ?? [];
      return withSlots(parts, { invalidHereafter: slotOf(parts, "invalidHereafter") + 1 });
    };
    await net.refusedTwice(async (_ctx, mode) => ({
      payer: borrower,
      w: await net.input(borrower),
      parts: oneSlotLate(mode === "local" ? honest : declared),
    }));
    await net.send(borrower, honest);
    const ended = await readPosition(net.ctx, id);
    expect(ended?.datum).toMatchObject({ state: "ended", holds: "proceeds" });

    // UC8 + SM-X04: close sends the whole value to a third address.
    const before = await usdcAt(stranger.address);
    const close = await buildClose(net.ctx, {
      ...(await net.input(lender)),
      positionId: id,
      to: stranger.address,
    });
    const certs = (close.built.prototype.body.certs ?? []).map((c) => (c as { type: string }).type);
    expect(certs).toEqual(["STAKE_DEREGISTRATION"]);
    await net.send(lender, close);
    expect(await readPosition(net.ctx, id)).toBeNull();
    expect((await usdcAt(stranger.address)) - before).toBe(100n * ADA);
  });

  it("UC8 cancel an Offer", async () => {
    const id = await create();
    await net.send(
      lender,
      await buildClose(net.ctx, { ...(await net.input(lender)), positionId: id }),
    );
    expect(await readPosition(net.ctx, id)).toBeNull();
  });

  it("UC10 SM-PR02 SM-PR04 the updater proposes on a two-source move, then applies; one source does nothing", async () => {
    const quote =
      (usd: number): FetchJson =>
      (url) =>
        Promise.resolve(url.includes("coingecko") ? { cardano: { usd } } : { price: String(usd) });
    const deps = (sources: string[]) => ({
      ctx: net.ctx,
      wallet: net.priceAdmin.wallet,
      quote: () => fetchAdaUsd(sources, quote(0.45)),
      decimals: TUSDC.decimals,
      submit: (tx: Parameters<Devnet["send"]>[1]) => net.send(net.priceAdmin, tx),
    });
    expect((await updatePriceOnce(deps(["coingecko"]))).action).toBe("none");
    const proposed = await updatePriceOnce(deps(["coingecko", "binance"]));
    expect(proposed.action).toBe("propose");
    const pending = await readPrice(net.ctx);
    expect(pending.next).toEqual(proposed.record);
    await until(pending.nextApply ?? 0);
    expect((await updatePriceOnce(deps(["coingecko", "binance"]))).action).toBe("apply");
    expect((await readPrice(net.ctx)).price).toEqual(proposed.record);
  });

  it("UC5 KeepLending: the repayment goes back on offer as the next cycle", async () => {
    const untilMs = Date.now() + 1_800_000;
    const id = await create({ end: { kind: "keepLending", until: untilMs } });
    const active = await take(id);
    await until(dueOf(active) - active.clock.repayWindowMs);
    await net.send(
      borrower,
      await buildRepay(net.ctx, { ...(await net.input(borrower)), positionId: id }),
    );
    const reposted = await readPosition(net.ctx, id);
    expect(reposted?.datum).toMatchObject({ state: "offer", cycle: 1, expiresAt: untilMs });
    await net.send(
      lender,
      await buildClose(net.ctx, { ...(await net.input(lender)), positionId: id }),
    );
  });

  it("UC6 Renewable: the borrower gives notice; the due date is the period end it reaches", async () => {
    const id = await create({ end: { kind: "renewable" } });
    const active = await take(id);
    expect(active.due).toBeNull();
    const notice = await buildGiveNotice(net.ctx, {
      ...(await net.input(borrower)),
      positionId: id,
      as: "borrower",
    });
    await net.send(borrower, notice);
    const noticed = await readPosition(net.ctx, id);
    if (noticed?.datum.state !== "active") throw new Error("not active");
    expect(noticed.datum.due).toBe(noticeDue(active, notice.validTo ?? 0));
    expect(
      await sdkCode(
        buildGiveNotice(net.ctx, { ...(await net.input(lender)), positionId: id, as: "lender" }),
      ),
    ).toBe("notice-given");
  });

  it("UC7 UC9 SM-T09 EC-05 default: the new lender-token holder withdraws and claims in the first slot after grace", async () => {
    const id = await create();
    // SM-T09: principal and borrower token to a third address.
    const before = await usdcAt(stranger.address);
    const active = await take(id, borrower, stranger.address);
    expect((await usdcAt(stranger.address)) - before).toBe(100n * ADA);
    const units = (await readPosition(net.ctx, id))?.units;
    const borrowerUnit = units?.borrower ?? null;
    if (units === undefined || borrowerUnit === null) throw new Error("no borrower token");
    expect(
      (await net.deployer.provider.fetchAddressUTxOs(stranger.address)).some((u) =>
        u.output.amount.some((a) => a.unit === borrowerUnit),
      ),
    ).toBe(true);

    // UC9: the lender token moves; the new holder has the lender's rights at once.
    const heir = await net.party(0n, 50n * ADA);
    const lenderUnit = units.lender;
    await net.send(
      lender,
      await buildTransfer(net.ctx, {
        ...(await net.input(lender)),
        unit: lenderUnit,
        to: heir.address,
      }),
    );
    await net.send(
      heir,
      await buildWithdrawRewards(net.ctx, { ...(await net.input(heir)), positionId: id }),
    );
    expect(
      await sdkCode(
        buildWithdrawRewards(net.ctx, { ...(await net.input(lender)), positionId: id }),
      ),
    ).toBe("not-holder");

    // EC-05: the claim's range starts at due + grace; one slot earlier fails.
    const from = dueOf(active) + active.clock.graceMs;
    await until(from);
    const claim = async (ctx: Ctx) =>
      buildClaimDefault(ctx, { ...(await net.input(heir)), positionId: id });
    expect((await claim(net.ctx)).validFrom).toBe(from);
    await net.refusedTwice(async (ctx) => {
      const parts = (await claim(ctx)).parts ?? [];
      const first = slotOf(parts, "invalidBefore");
      return {
        payer: heir,
        w: await net.input(heir),
        parts: withSlots(parts, { invalidBefore: first - 1 }),
      };
    });
    await net.send(heir, await claim(net.ctx));
    expect((await readPosition(net.ctx, id))?.datum).toMatchObject({
      state: "ended",
      holds: "collateral",
    });
    await net.send(heir, await buildClose(net.ctx, { ...(await net.input(heir)), positionId: id }));
    expect(await readPosition(net.ctx, id)).toBeNull();
  });

  it("SM-S07 EC-08 anyone withdraws a rewards_to = Some(a) loan; a gets its tagged share, the treasury at least 1 ADA", async () => {
    const deadline = Date.now() + 480_000;
    while ((await readStakeAccount(net.ctx, small)).withdrawable === 0n) {
      if (Date.now() > deadline) throw new Error("no rewards after 8 minutes");
      await sleep(10_000);
    }
    const tx = await buildWithdrawRewards(net.ctx, {
      ...(await net.input(stranger)),
      positionId: small,
    });
    const amount = (await readStakeAccount(net.ctx, small)).withdrawable;
    const hash = await net.send(stranger, tx);
    const outputs = await net.deployer.provider.fetchUTxOs(hash);
    const lovelace = (u: (typeof outputs)[number]) =>
      BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
    const toPayee = outputs.find((u) => u.output.address === payee.address);
    expect(toPayee?.output.plutusData).toBe(cborOf(payoutTag(small)));
    const share = (amount * 1_000n + 9_999n) / 10_000n;
    if (toPayee === undefined) throw new Error("no payee output");
    expect(lovelace(toPayee)).toBeGreaterThanOrEqual(amount - share);
    const stakeHash = stakeScript(net.deployment, small).hash;
    const toTreasury = outputs.find((u) => u.output.plutusData === cborOf(treasuryTag(stakeHash)));
    // EC-08: below 10 ADA of rewards the 10% share is under 1 ADA, so the treasury gets 1 ADA.
    if (toTreasury === undefined) throw new Error("no treasury output");
    expect(lovelace(toTreasury)).toBeGreaterThanOrEqual(share > ADA ? share : ADA);
    expect((await readStakeAccount(net.ctx, small)).withdrawable).toBe(0n);
  });

  it("UC10 EC-13 SM-G05 SM-C04 SM-T03 pause blocks only Create and Take", async () => {
    // Positions to act on while paused: a loan whose window opens soon, one to claim, one far from
    // its window, a renewable, and an offer.
    const small10 = { principalAmount: 10n * ADA };
    const toRepay = await create(small10);
    const repayD = await take(toRepay);
    const toClaim = await create(small10);
    const claimD = await take(toClaim);
    const far = await create({ ...small10, termMs: 1_800_000 });
    await take(far);
    const renewable = await create({ ...small10, end: { kind: "renewable" } });
    await take(renewable);
    const offer = await create(small10);
    const spare = await create(small10);

    const { settings } = await readSettings(net.ctx);
    await net.send(
      net.admin,
      await buildProposeSettings(net.ctx, {
        ...(await net.input(net.admin)),
        settings: { ...settings, paused: true },
        signers: [net.admin.keyHash],
      }),
    );
    await until((await readSettingsProposal(net.ctx)).nextApply ?? 0);
    await net.send(
      net.admin,
      await buildApplySettings(net.ctx, {
        ...(await net.input(net.admin)),
        signers: [net.admin.keyHash],
      }),
    );
    expect((await readSettings(net.ctx)).settings.paused).toBe(true);

    // Create and Take: the SDK refuses; a client lying that Settings is not paused is refused by the node.
    const createW = async (ctx: Ctx) =>
      buildCreate(ctx, {
        ...(await net.input(lender)),
        terms: terms(),
        expiresAt: Date.now() + 3_600_000,
        pool: net.pool,
      });
    const takeW = async (ctx: Ctx) =>
      buildTake(ctx, { ...(await net.input(borrower)), positionId: spare });
    expect(await sdkCode(createW(net.ctx))).toBe("paused");
    expect(await sdkCode(takeW(net.ctx))).toBe("paused");
    const unpaused = lyingSettings(net.nodeCtx, (s) => ({ ...s, paused: false }));
    await rejection(net.send(lender, await createW(unpaused)));
    await rejection(net.send(borrower, await takeW(unpaused)));

    // Everything else passes: Repay, SetPayouts, withdraw, pool, vote, GiveNotice, Close,
    // ClaimDefault.
    await until(dueOf(repayD) - repayD.clock.repayWindowMs);
    await net.send(
      borrower,
      await buildRepay(net.ctx, { ...(await net.input(borrower)), positionId: toRepay }),
    );
    await net.send(
      lender,
      await buildSetPayouts(net.ctx, {
        ...(await net.input(lender)),
        positionId: far,
        rewardsTo: lender.address,
        proceedsTo: null,
      }),
    );
    await net.send(
      lender,
      await buildWithdrawRewards(net.ctx, { ...(await net.input(lender)), positionId: far }),
    );
    // Pool and vote changes pass too (EC-13).
    await net.send(
      lender,
      await buildDelegatePool(net.ctx, {
        ...(await net.input(lender)),
        positionId: far,
        pool: net.pool,
      }),
    );
    await net.send(
      borrower,
      await buildDelegateVote(net.ctx, {
        ...(await net.input(borrower)),
        positionId: far,
        drep: { alwaysAbstain: null },
      }),
    );
    await net.send(
      lender,
      await buildGiveNotice(net.ctx, {
        ...(await net.input(lender)),
        positionId: renewable,
        as: "lender",
      }),
    );
    await net.send(
      lender,
      await buildClose(net.ctx, { ...(await net.input(lender)), positionId: offer }),
    );
    await until(dueOf(claimD) + claimD.clock.graceMs);
    await net.send(
      lender,
      await buildClaimDefault(net.ctx, { ...(await net.input(lender)), positionId: toClaim }),
    );
    expect((await readPosition(net.ctx, toClaim))?.datum.state).toBe("ended");
    expect(await readPosition(net.ctx, offer)).toBeNull();
  });
});
