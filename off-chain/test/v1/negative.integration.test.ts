// dn/neg: adversarial transactions on a Yaci devnet, each refused by the real
// validators (STATE_MACHINES.md section 2, method 8.9). Every test builds the
// honest transaction with the SDK, changes one thing, and expects a refusal
// twice: by MeshJS's local evaluation (it does not build) and by the node
// itself (built with `evaluator: null`, refused at submit). Each test is named
// after the rows it covers.
//
// Needs what dn/flows needs (harness.ts). Takes ~12 min: it waits for a repay
// window, for rewards to appear, and for a price proposal to apply.
import {
  certificate,
  guard,
  mint,
  output,
  referenceInput,
  slotAt,
  spend,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { encodePositionDatum, mintRedeemer, spendRedeemer } from "../../src/yieldloan/codec.js";
import { builderData, parseDatum } from "../../src/yieldloan/data.js";
import { borrowerTokenName, lenderTokenName, stateTokenName } from "../../src/yieldloan/ids.js";
import {
  buildApplyPrice,
  buildClose,
  buildCreate,
  buildDelegatePool,
  buildDelegateVote,
  buildGiveNotice,
  buildProposePrice,
  buildRepay,
  buildSetPayouts,
  buildTake,
  buildWithdrawRewards,
  readPosition,
  readPrice,
  readStakeAccount,
  type Ctx,
  type PositionDatum,
  MIN_RESERVE_LOVELACE,
  type YieldLoanError,
} from "../../src/yieldloan/index.js";
import { stakeScript } from "../../src/yieldloan/scripts.js";
import { adminParts } from "../../src/yieldloan/tx/price.js";
import { noticeDue } from "../../src/yieldloan/time.js";
import { build, loanRef, redeemer } from "../../src/yieldloan/tx/common.js";
import { stakeWitness } from "../../src/yieldloan/tx/stake.js";
import { readPositionUtxo } from "../../src/yieldloan/chain.js";
import {
  ADA,
  byKind,
  byLabel,
  change,
  devnetUp,
  Devnet,
  drop,
  keySpend,
  lyingSettings,
  rejection,
  sleep,
  until,
  valueOf,
  withAsset,
  withDatum,
  withLovelace,
  withMint,
  withSlots,
  type Attempt,
  type Party,
} from "./harness.js";

/** The position UTxO as a part to spend with `action`, and its datum. */
async function positionSpend(
  ctx: Ctx,
  id: string,
  action: Parameters<typeof spendRedeemer>[0],
): Promise<{ part: TxPart; utxo: UTxO; datum: PositionDatum }> {
  const found = await readPositionUtxo(ctx, id);
  if (found === null) throw new Error(`no position ${id}`);
  const part = spend.plutus({
    utxo: found.utxo,
    script: loanRef(ctx),
    redeemer: redeemer(ctx, spendRedeemer(action)),
    datum: "inline",
    label: "position",
  });
  return { part, utxo: found.utxo, datum: found.position.datum };
}

/** An output at `utxo`'s address with its value (plus `extra`) and `datum`. */
function positionOut(
  utxo: UTxO,
  datum: PositionDatum,
  extra: Record<string, bigint> = {},
  scriptRef?: { code: string; version: "V3" },
): TxPart {
  const value = valueOf(utxo);
  for (const [unit, q] of Object.entries(extra)) value[unit] = (value[unit] ?? 0n) + q;
  return output({
    address: utxo.output.address,
    value,
    datum: { type: "inline", data: builderData(encodePositionDatum(datum)) },
    ...(scriptRef === undefined ? {} : { scriptRef }),
    label: "position",
  });
}

describe.skipIf(!devnetUp)("dn/neg", () => {
  const net = new Devnet();
  let lender: Party;
  let borrower: Party;
  let stranger: Party;
  /** Offers that stay open (A, B), a dated loan (L), a renewable loan (R). */
  let offerA: string;
  let offerB: string;
  let loanL: string;
  let loanR: string;

  const attempt = async (payer: Party, parts: TxPart[], cosigners: Party[] = []) =>
    ({ payer, w: await net.input(payer), parts, cosigners }) satisfies Attempt;
  const policy = () => net.deployment.loan.policyId;

  async function create(change: Parameters<Devnet["terms"]>[0] = {}): Promise<string> {
    const tx = await buildCreate(net.ctx, {
      ...(await net.input(lender)),
      terms: net.terms(change),
      expiresAt: Date.now() + 3_600_000,
      pool: net.pool,
    });
    await net.send(lender, tx);
    return tx.positionId;
  }

  async function take(id: string): Promise<void> {
    await net.send(
      borrower,
      await buildTake(net.ctx, { ...(await net.input(borrower)), positionId: id }),
    );
  }

  beforeAll(async () => {
    await net.setUp();
    lender = await net.party(1_000n * ADA, 300n * ADA);
    borrower = await net.party(0n, 2_000n * ADA);
    stranger = await net.party(0n, 100n * ADA);
    offerA = await create();
    offerB = await create();
    loanL = await create({ termMs: 180_000 });
    await take(loanL);
    loanR = await create({ end: { kind: "renewable" } });
    await take(loanR);
  });

  // --- Create ---

  /** The honest Create of the lender's next offer, changed by `fn`. */
  const badCreate =
    (fn: (parts: TxPart[], id: string, ctx: Ctx) => TxPart[]) => async (ctx: Ctx) => {
      const tx = await buildCreate(ctx, {
        ...(await net.input(lender)),
        terms: net.terms(),
        expiresAt: Date.now() + 3_600_000,
        pool: net.pool,
      });
      return attempt(lender, fn(tx.parts ?? [], tx.positionId, ctx));
    };

  it("SM-C03 terms outside Settings (ratio below min_ratio_bps) are refused", async () => {
    await net.refusedTwice(
      badCreate((parts) =>
        withDatum(parts, "position", {
          state: "offer",
          terms: net.terms({ ratioBps: 24_999 }),
          cycle: 0,
          expiresAt: Date.now() + 3_600_000,
        }),
      ),
    );
  });

  it("SM-C06 an offer too small to repay is refused at Create (review 2)", async () => {
    // The honest offers hold at least the floor.
    const honest = await readPositionUtxo(net.ctx, offerA);
    expect(honest?.position.reserveLovelace ?? 0n).toBeGreaterThanOrEqual(MIN_RESERVE_LOVELACE);
    // One lovelace below it: the Offer still meets its own ledger minimum (about 1.8 ADA), so
    // only the loan validator can refuse it.
    await net.refusedTwice(
      badCreate((parts) => withLovelace(parts, "position", MIN_RESERVE_LOVELACE - 1n)),
    );
  });

  it("SM-C05 a Create without the stake registration is refused", async () => {
    await net.refusedTwice(
      badCreate((parts) => drop(drop(parts, byLabel("register")), byLabel("pool"))),
    );
  });

  it("SM-S10 a vote-carrying registration at Create is refused", async () => {
    await net.refusedTwice(
      badCreate((parts, id, ctx) => {
        const { script, witness } = stakeWitness(ctx, id, "certify");
        return change(parts, byLabel("register"), () =>
          certificate.voteRegistrationAndDelegation({
            stake: script.rewardAddress,
            drep: "alwaysAbstain",
            witness,
            label: "register",
          }),
        );
      }),
    );
  });

  it("NP-01 a second state token at Create is refused", async () => {
    await net.refusedTwice(
      badCreate((parts, id) =>
        withMint(parts, {
          [stateTokenName(id)]: 1n,
          [lenderTokenName(id)]: 1n,
          [stateTokenName(offerA)]: 1n,
        }),
      ),
    );
  });

  // --- SetPayouts on a dated Active (SEC-01) ---

  it("SM-P04 sec_01 SetPayouts on a dated Active without an upper bound, or ending inside the repay window, is refused", async () => {
    const position = await readPosition(net.ctx, loanL);
    if (position?.datum.state !== "active" || position.datum.due === null)
      throw new Error("L is not a dated loan");
    const { due, clock } = position.datum;
    const honest = async (ctx: Ctx) =>
      (
        await buildSetPayouts(ctx, {
          ...(await net.input(lender)),
          positionId: loanL,
          rewardsTo: stranger.address,
          proceedsTo: null,
        })
      ).parts ?? [];
    await net.refusedTwice(async (ctx) =>
      attempt(lender, withSlots(await honest(ctx), { invalidHereafter: null })),
    );
    // Inside the node's forecast horizon (30 s on the devnet), so the script, not the ledger's
    // horizon check, is what refuses it.
    const opens = due - clock.repayWindowMs;
    await until(opens - 18_000);
    const intoWindow = slotAt(net.deployer.network, opens + 1_000, "down");
    await net.refusedTwice(async (ctx) =>
      attempt(lender, withSlots(await honest(ctx), { invalidHereafter: intoWindow })),
    );
  });

  // --- Take ---

  it("SM-T01 Take on an Active is refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const { part, utxo, datum } = await positionSpend(ctx, loanL, "take");
      return attempt(borrower, [part, positionOut(utxo, datum)]);
    });
  });

  /** The honest Take of offer A, changed by `fn` (it is never submitted). */
  const badTake =
    (fn: (parts: TxPart[], ctx: Ctx) => TxPart[] | Promise<TxPart[]>) => async (ctx: Ctx) => {
      const tx = await buildTake(ctx, { ...(await net.input(borrower)), positionId: offerA });
      return attempt(borrower, await fn(tx.parts ?? [], ctx));
    };

  it("SM-T06 NP-02 a Take without the borrower token, or with another cycle's, is refused", async () => {
    const cycle0 = borrowerTokenName(offerA, 0);
    const cycle1 = borrowerTokenName(offerA, 1);
    await net.refusedTwice(
      badTake((parts) => drop(withAsset(parts, "principal", policy(), cycle0, 0n), byKind("mint"))),
    );
    await net.refusedTwice(
      badTake((parts) =>
        withAsset(
          withAsset(withMint(parts, { [cycle1]: 1n }), "principal", policy(), cycle0, 0n),
          "principal",
          policy(),
          cycle1,
          1n,
        ),
      ),
    );
  });

  it("SM-T06 NP-01 a Take minting a second state token is refused", async () => {
    await net.refusedTwice(
      badTake((parts) =>
        withMint(parts, { [borrowerTokenName(offerA, 0)]: 1n, [stateTokenName(offerB)]: 1n }),
      ),
    );
  });

  it("NP-18 a Take against a copy of the price record without the price NFT is refused", async () => {
    const { utxo } = await readPrice(net.ctx);
    const datum = utxo.output.plutusData;
    if (datum === undefined) throw new Error("the price record has no datum");
    const fake = await build(
      net.ctx,
      await net.input(stranger),
      [
        output({
          address: stranger.address,
          value: { lovelace: 5n * ADA },
          datum: { type: "inline", data: builderData(parseDatum(datum)) },
          label: "fake price",
        }),
      ],
      { positionId: "", scripts: false },
    );
    const hash = await net.send(stranger, fake);
    const fakeUtxo = (await net.deployer.provider.fetchUTxOs(hash)).find(
      (u) => u.output.address === stranger.address && u.output.plutusData !== undefined,
    );
    if (fakeUtxo === undefined) throw new Error("no fake price UTxO");
    await net.refusedTwice(
      badTake((parts) =>
        change(parts, byLabel("price"), () => referenceInput({ utxo: fakeUtxo, label: "price" })),
      ),
    );
  });

  // --- SetPayouts on an Offer ---

  const honestPayouts = async (ctx: Ctx, id: string) =>
    (
      await buildSetPayouts(ctx, {
        ...(await net.input(lender)),
        positionId: id,
        rewardsTo: stranger.address,
        proceedsTo: null,
      })
    ).parts ?? [];

  it("SM-P03 a payout to the loan script is refused", async () => {
    const before = await readPosition(net.ctx, offerA);
    if (before === null) throw new Error("no offer A");
    await net.refusedTwice(async (ctx) =>
      attempt(
        lender,
        withDatum(await honestPayouts(ctx, offerA), "position", {
          ...before.datum,
          terms: { ...before.datum.terms, proceedsTo: net.deployment.loan.address },
        }),
      ),
    );
  });

  it("NP-08 SetPayouts changing the terms is refused", async () => {
    const before = await readPosition(net.ctx, offerA);
    if (before === null) throw new Error("no offer A");
    await net.refusedTwice(async (ctx) =>
      attempt(
        lender,
        withDatum(await honestPayouts(ctx, offerA), "position", {
          ...before.datum,
          terms: { ...before.datum.terms, rewardsTo: stranger.address, ratioBps: 40_000 },
        }),
      ),
    );
  });

  it("NP-11 a foreign token added to the position is refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const parts = await honestPayouts(ctx, offerA);
      const { utxo, datum } = await positionSpend(ctx, offerA, "setPayouts");
      const next = { ...datum, terms: { ...datum.terms, rewardsTo: stranger.address } };
      // The lender token of offer B: a token that is neither the state token nor the principal.
      const extra = { [policy() + lenderTokenName(offerB)]: 1n };
      return attempt(
        lender,
        change(parts, byLabel("position"), (p) =>
          p.kind === "output" ? positionOut(utxo, next, extra) : p,
        ),
      );
    });
  });

  it("NP-12 a reference script on the position output is refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const parts = await honestPayouts(ctx, offerA);
      const { utxo, datum } = await positionSpend(ctx, offerA, "setPayouts");
      const next = { ...datum, terms: { ...datum.terms, rewardsTo: stranger.address } };
      const code = stakeScript(ctx.deployment, offerA).cbor;
      return attempt(
        lender,
        change(parts, byLabel("position"), (p) =>
          p.kind === "output"
            ? positionOut(utxo, next, { lovelace: 20n * ADA }, { code, version: "V3" })
            : p,
        ),
      );
    });
  });

  // --- General ---

  it("SM-G01 NP-13 two positions spent in one transaction are refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const a = await honestPayouts(ctx, offerA);
      const b = (await honestPayouts(ctx, offerB))
        .filter((p) => p.kind === "spend" || p.kind === "output")
        .map((p) => ({ ...p, label: `${(p as { label?: string }).label ?? "part"} b` }));
      return attempt(lender, [...a, ...b]);
    });
  });

  it("SM-G02 a stray UTxO at the loan script (no state token) cannot be spent", async () => {
    const before = await readPosition(net.ctx, offerA);
    if (before === null) throw new Error("no offer A");
    const datum = { type: "inline" as const, data: builderData(encodePositionDatum(before.datum)) };
    const sent = await build(
      net.ctx,
      await net.input(stranger),
      [output({ address: net.deployment.loan.address, value: { lovelace: 5n * ADA }, datum })],
      { positionId: "", scripts: false },
    );
    const hash = await net.send(stranger, sent);
    const stray = (await net.deployer.provider.fetchUTxOs(hash)).find(
      (u) => u.output.address === net.deployment.loan.address,
    );
    if (stray === undefined) throw new Error("no stray UTxO");
    await net.refusedTwice(async (ctx) =>
      attempt(stranger, [
        spend.plutus({
          utxo: stray,
          script: loanRef(ctx),
          redeemer: redeemer(ctx, spendRedeemer("setPayouts")),
          datum: "inline",
          label: "stray",
        }),
        output({ address: stranger.address, value: { lovelace: 5n * ADA } }),
      ]),
    );
  });

  it("SM-G03 a ByPosition mint with no position spent is refused", async () => {
    await net.refusedTwice(async (ctx) =>
      attempt(stranger, [
        mint.plutus({
          script: loanRef(ctx),
          redeemer: redeemer(ctx, mintRedeemer("byPosition")),
          assets: { [lenderTokenName(offerA)]: 1n },
          policyId: policy(),
          label: "mint",
        }),
      ]),
    );
  });

  // --- Stake powers ---

  it("NP-14 the lender side changing the vote is refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const tx = await buildDelegateVote(ctx, {
        ...(await net.input(borrower)),
        positionId: loanL,
        drep: { alwaysNoConfidence: null },
      });
      return attempt(
        lender,
        (tx.parts ?? []).filter((p) => !keySpend(p)),
      );
    });
  });

  it("NP-15 the borrower side changing the pool or withdrawing (rewards_to None) is refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const tx = await buildDelegatePool(ctx, {
        ...(await net.input(lender)),
        positionId: loanL,
        pool: net.pool,
      });
      return attempt(
        borrower,
        (tx.parts ?? []).filter((p) => !keySpend(p)),
      );
    });
    await net.refusedTwice(async (ctx) => {
      const tx = await buildWithdrawRewards(ctx, {
        ...(await net.input(lender)),
        positionId: loanL,
      });
      return attempt(
        borrower,
        (tx.parts ?? []).filter((p) => !keySpend(p)),
      );
    });
  });

  it("NP-16 NP-15 deregistering the stake script while the position exists is refused", async () => {
    // The lender's own Close of offer B without the position spend and the burn.
    await net.refusedTwice(async (ctx) => {
      const tx = await buildClose(ctx, { ...(await net.input(lender)), positionId: offerB });
      const parts = (tx.parts ?? []).filter(
        (p) => !(p.kind === "spend" && !keySpend(p)) && p.kind !== "mint",
      );
      return attempt(lender, parts);
    });
    // The borrower of L deregistering it.
    await net.refusedTwice(async (ctx) => {
      const { script, witness } = stakeWitness(ctx, loanL, "certify");
      return attempt(borrower, [
        certificate.stakeDeregistration({ stake: script.rewardAddress, witness, label: "dereg" }),
      ]);
    });
  });

  // --- GiveNotice ---

  it("NP-08 GiveNotice changing the terms is refused", async () => {
    await net.refusedTwice(async (ctx) => {
      const tx = await buildGiveNotice(ctx, {
        ...(await net.input(lender)),
        positionId: loanR,
        as: "lender",
      });
      const { datum } = await positionSpend(ctx, loanR, "giveNotice");
      if (datum.state !== "active") throw new Error("R is not active");
      return attempt(
        lender,
        withDatum(tx.parts ?? [], "position", {
          ...datum,
          due: noticeDue(datum, tx.validTo ?? 0),
          terms: { ...datum.terms, ratioBps: 40_000 },
        }),
      );
    });
  });

  // --- Admin ---

  it("SM-PR03 a price proposal without the admin signature, or signed by a non-member, is refused", async () => {
    const record = { num: 450_000n, den: 1n, asOf: Date.now() - 30_000 };
    await net.refusedTwice(async (ctx) => {
      const tx = await buildProposePrice(ctx, {
        ...(await net.input(net.priceAdmin)),
        record,
        signers: [net.priceAdmin.keyHash],
      });
      return attempt(net.priceAdmin, drop(tx.parts ?? [], byKind("guard")));
    });
    // A non-member's signature instead of the admin's.
    await net.refusedTwice(async (ctx) => {
      const tx = await buildProposePrice(ctx, {
        ...(await net.input(stranger)),
        record,
        signers: [net.priceAdmin.keyHash],
      });
      return attempt(
        stranger,
        change(tx.parts ?? [], byKind("guard"), () =>
          guard.pubKey({ keyHash: stranger.keyHash, label: "admin signer" }),
        ),
      );
    });
  });

  it("SM-PR05 the protocol admin alone cannot move the price (review 2: the price record has its own admin)", async () => {
    const record = { num: 450_000n, den: 1n, asOf: Date.now() - 30_000 };
    await net.refusedTwice(async (ctx) => {
      const tx = await buildProposePrice(ctx, {
        ...(await net.input(net.admin)),
        record,
        signers: [net.priceAdmin.keyHash],
      });
      // The protocol admin's withdraw-zero and signature in place of the price admin's.
      const parts = (tx.parts ?? []).filter((p) => p.kind !== "withdrawal" && p.kind !== "guard");
      return attempt(net.admin, [...parts, ...adminParts(ctx, [net.admin.keyHash], "settings")]);
    });
  });

  // --- Repay (inside L's window) ---

  it("SM-R03 NP-04 SM-R07 a Repay without the burn, or without the abstain certificate, is refused", async () => {
    const position = await readPosition(net.ctx, loanL);
    if (position?.datum.state !== "active" || position.datum.due === null)
      throw new Error("L is not a dated loan");
    await until(position.datum.due - position.datum.clock.repayWindowMs);
    const honest = async (ctx: Ctx) =>
      (await buildRepay(ctx, { ...(await net.input(borrower)), positionId: loanL })).parts ?? [];
    // SM-R03 / NP-04: no burn (the borrower token stays in the wallet).
    await net.refusedTwice(async (ctx) =>
      attempt(borrower, drop(await honest(ctx), byKind("mint"))),
    );
    // SM-R07: no vote certificate, or a vote to NoConfidence instead of AlwaysAbstain.
    await net.refusedTwice(async (ctx) =>
      attempt(borrower, drop(await honest(ctx), byLabel("abstain"))),
    );
    await net.refusedTwice(async (ctx) => {
      const { script, witness } = stakeWitness(ctx, loanL, "certify");
      return attempt(
        borrower,
        change(await honest(ctx), byLabel("abstain"), () =>
          certificate.voteDelegation({
            stake: script.rewardAddress,
            drep: "alwaysNoConfidence",
            witness,
            label: "abstain",
          }),
        ),
      );
    });
  });

  // --- Withdraw without the treasury share (needs rewards: they appear a few epochs in) ---

  it("NP-17 a reward withdrawal without the treasury share is refused", async () => {
    const deadline = Date.now() + 480_000;
    while ((await readStakeAccount(net.ctx, loanR)).withdrawable === 0n) {
      if (Date.now() > deadline) throw new Error("no rewards on R after 8 minutes");
      await sleep(10_000);
    }
    await net.refusedTwice(async (ctx) => {
      const tx = await buildWithdrawRewards(ctx, {
        ...(await net.input(lender)),
        positionId: loanR,
      });
      return attempt(lender, drop(tx.parts ?? [], byLabel("treasury")));
    });
  });

  // --- Price out of bounds (last: it moves the price) ---

  it("EC-02 a Take at a price above max_price is refused (SDK: price-out-of-bounds; node)", async () => {
    const record = { num: 100_000_001n, den: 1n, asOf: Date.now() - 30_000 };
    await net.send(
      net.priceAdmin,
      await buildProposePrice(net.ctx, {
        ...(await net.input(net.priceAdmin)),
        record,
        signers: [net.priceAdmin.keyHash],
      }),
    );
    await until((await readPrice(net.ctx)).nextApply ?? 0);
    await net.send(
      net.priceAdmin,
      await buildApplyPrice(net.ctx, {
        ...(await net.input(net.priceAdmin)),
        signers: [net.priceAdmin.keyHash],
      }),
    );
    expect((await readPrice(net.ctx)).price).toEqual(record);
    // The SDK refuses to build it.
    const sdk = await buildTake(net.ctx, {
      ...(await net.input(borrower)),
      positionId: offerA,
    }).then(
      () => null,
      (e: unknown) => (e as YieldLoanError).code,
    );
    expect(sdk).toBe("price-out-of-bounds");
    // A client that lies about Settings (max_price raised) builds it; the node refuses it.
    const lying = lyingSettings(net.nodeCtx, (settings) => ({
      ...settings,
      maxPrice: { num: 1_000_000_000n, den: 1n },
    }));
    const tx = await buildTake(lying, { ...(await net.input(borrower)), positionId: offerA });
    await rejection(net.send(borrower, tx));
  });
});
