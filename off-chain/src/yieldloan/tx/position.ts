// The position's transactions (spec/v1.md section 4.1, INTERFACES.md section
// 1.6): Create, Take, Repay, ClaimDefault, GiveNotice, SetPayouts, Close. Each
// re-reads the position by id, checks the validator's guards and returns an
// unsigned transaction, or throws `YieldLoanError`.
import {
  certificate,
  mint,
  output,
  referenceInput,
  spend,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";

import {
  horizonOf,
  networkOf,
  nowOf,
  quantityOf,
  readPrice,
  readSettings,
  readStakeAccount,
} from "../chain.js";
import { encodePositionDatum, mintRedeemer, payoutTag, spendRedeemer } from "../codec.js";
import { builderData } from "../data.js";
import { YieldLoanError } from "../errors.js";
import { borrowerTokenName, lenderTokenName, positionIdOf, stateTokenName } from "../ids.js";
import { collateralFor, protocolFee } from "../money.js";
import { checkPrice, MIN_RESERVE_LOVELACE, payoutProblem, termsProblem } from "../rules.js";
import { positionAddress } from "../scripts.js";
import { claimFrom, dueAtTake, noticeDue, repayWindow, SUBMIT_MARGIN_MS } from "../time.js";
import type {
  ActiveDatum,
  Ctx,
  DRep,
  Hex,
  LoanTerms,
  Position,
  PositionDatum,
  ProtocolSettings,
} from "../types.js";
import {
  LAG_MS,
  rangeOf,
  rangeUntil,
  submitMarginMs,
  TTL_MS,
  usableHorizonMs,
  type Range,
} from "../validity.js";
import {
  build,
  checkCollateral,
  checkFunds,
  drepInput,
  holderUtxo,
  livePosition,
  loanRef,
  minLovelace,
  redeemer,
  spendable,
  unitOf,
  validityPart,
  wrongState,
  type BuiltTx,
  type WalletInput,
} from "./common.js";
import { stakeWitness, withdrawParts } from "./stake.js";

/** When a stale price is expected to be replaced: the updater runs every few minutes. */
export const PRICE_RETRY_MS = 60_000;

const datumPart = (ctx: Ctx, d: PositionDatum) => ({
  type: "inline" as const,
  data: builderData(encodePositionDatum(d, ctx.network)),
});

function spendPosition(ctx: Ctx, utxo: UTxO, action: Parameters<typeof spendRedeemer>[0]): TxPart {
  return spend.plutus({
    utxo,
    script: loanRef(ctx),
    redeemer: redeemer(ctx, spendRedeemer(action)),
    datum: "inline",
    label: "position",
  });
}

function mintPart(ctx: Ctx, assets: Record<string, bigint>, data = mintRedeemer("byPosition")) {
  return mint.plutus({
    script: loanRef(ctx),
    redeemer: redeemer(ctx, data),
    assets,
    policyId: ctx.deployment.loan.policyId,
    label: "mint",
  });
}

/** The position output: the state token, `lovelace`, and `principal` of the principal if any. */
function positionOutput(
  ctx: Ctx,
  position: Pick<Position, "id">,
  datum: PositionDatum,
  lovelace: bigint,
  principal: bigint,
): TxPart {
  const value: Record<string, bigint> = {
    lovelace,
    [ctx.deployment.loan.policyId + stateTokenName(position.id)]: 1n,
  };
  if (principal > 0n) value[unitOf(datum.terms.principal)] = principal;
  return output({
    address: positionAddress(ctx.deployment, position.id, datum.state),
    value,
    datum: datumPart(ctx, datum),
    label: "position",
  });
}

const tagged = (id: Hex) => ({ type: "inline" as const, data: builderData(payoutTag(id)) });

/**
 * The ledger min-ADA of the largest position output this offer can become (the Offer, a repost,
 * or an Ended one at the staked address). The value is fixed for life (SM-P02), so it is sized for
 * both payouts set to the longest (base) address, whatever the terms say now: SetPayouts may set
 * them later.
 */
async function largestMinLovelace(
  ctx: Ctx,
  id: Hex,
  created: LoanTerms,
  expiresAt: number,
): Promise<bigint> {
  const state = ctx.deployment.loan.policyId + stateTokenName(id);
  const longest = positionAddress(ctx.deployment, id, "active");
  const terms: LoanTerms = { ...created, rewardsTo: longest, proceedsTo: longest };
  const principal = unitOf(terms.principal);
  const shapes: { datum: PositionDatum; principal: boolean }[] = [
    { datum: { state: "offer", terms, cycle: 1_000_000, expiresAt }, principal: true },
    { datum: { state: "ended", terms, cycle: 1_000_000, holds: "proceeds" }, principal: true },
  ];
  const needs = await Promise.all(
    shapes.map(({ datum, principal: holds }) =>
      minLovelace(ctx, {
        address: positionAddress(ctx.deployment, id, datum.state === "offer" ? "offer" : "ended"),
        value: {
          lovelace: 10_000_000n,
          [state]: 1n,
          ...(holds ? { [principal]: terms.principalAmount } : {}),
        },
        datum: datumPart(ctx, datum),
      }),
    ),
  );
  return needs.reduce((a, n) => (n > a ? n : a), MIN_RESERVE_LOVELACE);
}

/** The reserve a new offer holds: `largestMinLovelace` rounded up to a whole ADA (SM-C06). */
async function reserveFor(
  ctx: Ctx,
  id: Hex,
  created: LoanTerms,
  expiresAt: number,
): Promise<bigint> {
  const needed = await largestMinLovelace(ctx, id, created, expiresAt);
  return ((needed + 999_999n) / 1_000_000n) * 1_000_000n;
}

/**
 * An offer whose reserve cannot pay for the outputs Repay must leave (SM-C06; external review 2,
 * item 1). The loan validator refuses such an offer at Create; this check keeps a borrower from
 * taking one posted under an older script, which would be repayable never.
 */
async function checkRepayable(
  ctx: Ctx,
  position: Position,
  offer: PositionDatum & { state: "offer" },
) {
  const needed = await largestMinLovelace(ctx, position.id, offer.terms, offer.expiresAt);
  if (position.reserveLovelace < needed) {
    const detail = "this offer holds too little ADA to ever be repaid";
    throw new YieldLoanError("bad-terms", detail, { detail });
  }
}

/**
 * Create (SM-C01 to SM-C05): spend a wallet UTxO as the seed, mint the state and lender tokens,
 * post the Offer (principal + reserve) at the loan script's enterprise address, register the
 * position's stake script and delegate it to `pool`.
 */
export async function buildCreate(
  ctx: Ctx,
  w: WalletInput & { terms: LoanTerms; expiresAt: number; pool: string; lenderTokenTo?: string },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const { settings, utxo: settingsUtxo } = await readSettings(ctx);
  if (settings.paused) throw new YieldLoanError("paused", "Settings is paused");
  const problem = termsProblem(w.terms, settings, ctx.deployment.loan.scriptHash);
  if (problem !== null) throw new YieldLoanError("bad-terms", problem, { detail: problem });
  if (!Number.isSafeInteger(w.expiresAt) || w.expiresAt - now < SUBMIT_MARGIN_MS) {
    const detail = "the offer must stay open for at least a minute";
    throw new YieldLoanError("bad-terms", detail, { detail });
  }
  checkFunds(w, unitOf(w.terms.principal), w.terms.principalAmount, "principal");
  const [seed] = spendable(w);
  if (seed === undefined) throw new YieldLoanError("insufficient-funds", "the wallet is empty");
  const id = positionIdOf(seed.input);
  const policy = ctx.deployment.loan.policyId;
  const reserve = await reserveFor(ctx, id, w.terms, w.expiresAt);
  const { script, witness } = stakeWitness(ctx, id, "certify");
  const offer: PositionDatum = { state: "offer", terms: w.terms, cycle: 0, expiresAt: w.expiresAt };
  return build(
    ctx,
    w,
    [
      spend.pubKey({ utxo: seed, label: "seed" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      mintPart(
        ctx,
        { [stateTokenName(id)]: 1n, [lenderTokenName(id)]: 1n },
        mintRedeemer({ create: seed.input }),
      ),
      positionOutput(ctx, { id }, offer, reserve, w.terms.principalAmount),
      output({
        address: w.lenderTokenTo ?? w.walletAddress,
        value: { [policy + lenderTokenName(id)]: 1n },
        label: "lender",
      }),
      certificate.stakeRegistration({ stake: script.rewardAddress, witness, label: "register" }),
      certificate.stakeDelegation({
        stake: script.rewardAddress,
        pool: w.pool,
        witness,
        label: "pool",
      }),
    ],
    { positionId: id },
  );
}

/**
 * Take's range (SM-T02, SM-T04): from the price's `as_of` (or a little before now) to at most
 * `max_validity_ms` later, never after `expires_at`. `opened_at` is its upper bound.
 */
async function takeRange(
  ctx: Ctx,
  now: number,
  expiresAt: number,
  settings: ProtocolSettings,
  asOf: number,
): Promise<Range> {
  const [network, horizonMs] = await Promise.all([networkOf(ctx), horizonOf(ctx)]);
  const margin = submitMarginMs(horizonMs);
  if (expiresAt - now < margin) {
    throw new YieldLoanError("expired", "the offer expires too soon to take");
  }
  const from = rangeOf(network, Math.max(asOf, now - LAG_MS), null).validFrom ?? now;
  if (from > now) {
    throw new YieldLoanError("price-stale", "the price record is dated in the future", {
      retryAt: from,
    });
  }
  const until = Math.min(
    from + settings.maxValidityMs,
    now + TTL_MS,
    now + usableHorizonMs(horizonMs),
    expiresAt,
  );
  const range = rangeOf(network, from, until);
  if ((range.validTo ?? 0) - now < margin) {
    throw new YieldLoanError("expired", "too little time is left to take this offer");
  }
  return range;
}

/**
 * Take (SM-T01 to SM-T09): spend the Offer, read Settings and the price, mint the borrower token
 * for this cycle, post the Active output (collateral + reserve, staked to the position's script),
 * send the principal and the borrower token, and optionally delegate the vote.
 */
export async function buildTake(
  ctx: Ctx,
  w: WalletInput & {
    positionId: Hex;
    drep?: DRep | null;
    principalTo?: string;
    borrowerTokenTo?: string;
  },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const [{ position, utxo }, { settings, utxo: settingsUtxo }, { price, utxo: priceUtxo }] =
    await Promise.all([livePosition(ctx, w.positionId), readSettings(ctx), readPrice(ctx)]);
  const offer = position.datum;
  if (offer.state !== "offer") {
    throw new YieldLoanError("gone", "the offer was taken", { detail: "taken" });
  }
  if (settings.paused) throw new YieldLoanError("paused", "Settings is paused");
  if (now >= offer.expiresAt) throw new YieldLoanError("expired", "the offer expired");
  await checkRepayable(ctx, position, offer);
  const priceNft = settings.priceNft.policyId + settings.priceNft.assetName;
  if (quantityOf(priceUtxo, priceNft) !== 1n) {
    throw new YieldLoanError("not-deployed", "the price record does not hold Settings' price NFT");
  }
  const range = await takeRange(ctx, now, offer.expiresAt, settings, price.asOf);
  checkPrice(price, settings, range.validFrom ?? now, now + PRICE_RETRY_MS);
  const openedAt = range.validTo ?? now;
  const collateral = collateralFor(offer.terms, price);
  const due = dueAtTake(offer.terms, openedAt);
  if (due !== null && openedAt >= due - settings.repayWindowMs) {
    const detail = "the term is shorter than the repay window";
    throw new YieldLoanError("bad-terms", detail, { detail });
  }
  const active: ActiveDatum = {
    state: "active",
    terms: offer.terms,
    cycle: offer.cycle,
    collateralLovelace: collateral,
    openedAt,
    due,
    clock: {
      repayWindowMs: settings.repayWindowMs,
      graceMs: settings.graceMs,
      noticeMs: settings.noticeMs,
    },
  };
  checkFunds(w, "lovelace", collateral, "ADA");
  const policy = ctx.deployment.loan.policyId;
  const borrowerName = borrowerTokenName(position.id, offer.cycle);
  const fee = protocolFee(settings, offer.terms);
  const principalUnit = unitOf(offer.terms.principal);
  const principalTo = w.principalTo ?? w.walletAddress;
  const borrowerTo = w.borrowerTokenTo ?? w.walletAddress;
  const parts: TxPart[] = [
    spendPosition(ctx, utxo, "take"),
    referenceInput({ utxo: settingsUtxo, label: "settings" }),
    referenceInput({ utxo: priceUtxo, label: "price" }),
    mintPart(ctx, { [borrowerName]: 1n }),
    positionOutput(ctx, position, active, collateral + position.reserveLovelace, 0n),
    ...validityPart(range),
  ];
  const principalOut = offer.terms.principalAmount - fee;
  if (principalTo === borrowerTo) {
    parts.push(
      output({
        address: principalTo,
        value: { [principalUnit]: principalOut, [policy + borrowerName]: 1n },
        label: "principal",
      }),
    );
  } else {
    parts.push(
      output({
        address: principalTo,
        value: { [principalUnit]: principalOut },
        label: "principal",
      }),
      output({ address: borrowerTo, value: { [policy + borrowerName]: 1n }, label: "borrower" }),
    );
  }
  if (fee > 0n) {
    parts.push(
      output({
        address: settings.treasuryAddress,
        value: { [principalUnit]: fee },
        datum: tagged(position.id),
        label: "fee",
      }),
    );
  }
  if (w.drep !== undefined && w.drep !== null) {
    const { script, witness } = stakeWitness(ctx, position.id, "certify");
    parts.push(
      certificate.voteDelegation({
        stake: script.rewardAddress,
        drep: drepInput(w.drep),
        witness,
        label: "vote",
      }),
    );
  }
  return build(ctx, w, parts, { positionId: position.id, range });
}

/** The Active datum, or `wrong-state`. */
function activeOf(position: Position, now: number, action: string): ActiveDatum {
  if (position.datum.state !== "active") throw wrongState(position, now, action);
  return position.datum;
}

/**
 * Repay's range (SM-R02, EC-04, EC-07): from the window's start, ending by `due + grace` (an
 * exclusive upper bound may equal it); for KeepLending, before `until` when there is time to
 * repost.
 */
async function repayRange(ctx: Ctx, now: number, d: ActiveDatum): Promise<Range> {
  const window = repayWindow(d);
  if (window === null) {
    throw new YieldLoanError("wrong-state", "a renewable loan needs notice before repayment", {
      detail: "running",
    });
  }
  const [network, horizonMs] = await Promise.all([networkOf(ctx), horizonOf(ctx)]);
  const opens = rangeOf(network, Math.max(window.from, now - LAG_MS), null).validFrom ?? now;
  if (opens > now) {
    throw new YieldLoanError("too-early", "the repay window is not open yet", {
      retryAt: opens,
      detail: "repay",
    });
  }
  const margin = submitMarginMs(horizonMs);
  if (window.to - now < margin) {
    throw new YieldLoanError("too-late", "the repay window has closed (or closes too soon)");
  }
  let until = Math.min(window.to, now + TTL_MS, now + usableHorizonMs(horizonMs));
  const { end } = d.terms;
  if (end.kind === "keepLending" && end.until - now >= margin)
    until = Math.min(until, end.until - 1);
  return rangeOf(network, opens, until);
}

/**
 * Repay (SM-R01 to SM-R08): burn the current borrower token, pay the principal back, send the
 * collateral to `collateralTo` and reset the vote to AlwaysAbstain. KeepLending before `until`
 * reposts the offer (cycle + 1); otherwise the principal goes to `proceeds_to` (tagged) or waits
 * at the position (Ended Proceeds).
 */
export async function buildRepay(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; collateralTo?: string },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const { position, utxo } = await livePosition(ctx, w.positionId);
  const d = activeOf(position, now, "repayment");
  const borrowerUnit = position.units.borrower ?? "";
  const tokenUtxo = holderUtxo(w, borrowerUnit, "borrower");
  const range = await repayRange(ctx, now, d);
  const { terms } = d;
  checkFunds(w, unitOf(terms.principal), terms.principalAmount, "principal");
  const reserve = position.reserveLovelace;
  const repost = terms.end.kind === "keepLending" && (range.validTo ?? Infinity) < terms.end.until;
  const parts: TxPart[] = [
    spendPosition(ctx, utxo, "repay"),
    spend.pubKey({ utxo: tokenUtxo, label: "borrower token" }),
    mintPart(ctx, { [borrowerTokenName(position.id, d.cycle)]: -1n }),
    ...validityPart(range),
  ];
  if (repost && terms.end.kind === "keepLending") {
    const next: PositionDatum = {
      state: "offer",
      terms,
      cycle: d.cycle + 1,
      expiresAt: terms.end.until,
    };
    parts.push(positionOutput(ctx, position, next, reserve, terms.principalAmount));
  } else if (terms.proceedsTo !== null) {
    const ended: PositionDatum = { state: "ended", terms, cycle: d.cycle, holds: "nothing" };
    parts.push(
      positionOutput(ctx, position, ended, reserve, 0n),
      output({
        address: terms.proceedsTo,
        value: { [unitOf(terms.principal)]: terms.principalAmount },
        datum: tagged(position.id),
        label: "proceeds",
      }),
    );
  } else {
    const ended: PositionDatum = { state: "ended", terms, cycle: d.cycle, holds: "proceeds" };
    parts.push(positionOutput(ctx, position, ended, reserve, terms.principalAmount));
  }
  if (w.collateralTo !== undefined && w.collateralTo !== w.walletAddress) {
    parts.push(
      output({
        address: w.collateralTo,
        value: { lovelace: d.collateralLovelace },
        label: "collateral",
      }),
    );
  }
  const { script, witness } = stakeWitness(ctx, position.id, "certify");
  parts.push(
    certificate.voteDelegation({
      stake: script.rewardAddress,
      drep: "alwaysAbstain",
      witness,
      label: "abstain",
    }),
  );
  return build(ctx, w, parts, { positionId: position.id, range });
}

/**
 * ClaimDefault (SM-D01 to SM-D04): from `due + grace`. `proceeds_to = None`: the lender token, the
 * collateral stays at the position (Ended Collateral). `Some(a)`: anyone; the collateral goes to
 * `a`, tagged (Ended Nothing). Nothing is minted or burned.
 */
export async function buildClaimDefault(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const { position, utxo } = await livePosition(ctx, w.positionId);
  const d = activeOf(position, now, "claiming");
  const from = claimFrom(d);
  if (from === null) {
    throw new YieldLoanError("wrong-state", "a renewable loan without notice has no default", {
      detail: "running",
    });
  }
  const network = await networkOf(ctx);
  const range = rangeOf(network, from, null);
  if ((range.validFrom ?? from) > now) {
    throw new YieldLoanError("too-early", "the grace period has not ended", {
      retryAt: range.validFrom,
      detail: "claim",
    });
  }
  const { terms } = d;
  const parts: TxPart[] = [spendPosition(ctx, utxo, "claimDefault"), ...validityPart(range)];
  if (terms.proceedsTo === null) {
    parts.push(spend.pubKey({ utxo: holderUtxo(w, position.units.lender, "lender") }));
    const ended: PositionDatum = { state: "ended", terms, cycle: d.cycle, holds: "collateral" };
    parts.push(
      positionOutput(ctx, position, ended, d.collateralLovelace + position.reserveLovelace, 0n),
    );
  } else {
    const ended: PositionDatum = { state: "ended", terms, cycle: d.cycle, holds: "nothing" };
    parts.push(
      positionOutput(ctx, position, ended, position.reserveLovelace, 0n),
      output({
        address: terms.proceedsTo,
        value: { lovelace: d.collateralLovelace },
        datum: tagged(position.id),
        label: "proceeds",
      }),
    );
  }
  return build(ctx, w, parts, { positionId: position.id, range });
}

/** The position output again: same address, same value, a new datum (GiveNotice, SetPayouts). */
function sameValueOutput(ctx: Ctx, position: Position, utxo: UTxO, datum: PositionDatum): TxPart {
  return output({
    address: position.address,
    value: utxo.output.amount,
    datum: datumPart(ctx, datum),
    label: "position",
  });
}

/**
 * GiveNotice (SM-N01 to SM-N03): a running renewable loan; the lender or the current borrower
 * token; `due` becomes the first period end at or after the upper bound plus `notice_ms`.
 */
export async function buildGiveNotice(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; as: "lender" | "borrower" },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const { position, utxo } = await livePosition(ctx, w.positionId);
  const d = activeOf(position, now, "giving notice");
  if (d.terms.end.kind !== "renewable") {
    throw new YieldLoanError("not-renewable", "only a renewable loan takes notice");
  }
  if (d.due !== null) {
    throw new YieldLoanError("notice-given", "notice was already given", {
      detail: new Date(d.due).toISOString(),
    });
  }
  const unit = w.as === "lender" ? position.units.lender : (position.units.borrower ?? "");
  const tokenUtxo = holderUtxo(w, unit, w.as);
  const [network, horizonMs] = await Promise.all([networkOf(ctx), horizonOf(ctx)]);
  const range = rangeUntil(network, now, now + TTL_MS, horizonMs);
  const next: ActiveDatum = { ...d, due: noticeDue(d, range.validTo ?? now) };
  return build(
    ctx,
    w,
    [
      spendPosition(ctx, utxo, "giveNotice"),
      spend.pubKey({ utxo: tokenUtxo, label: `${w.as} token` }),
      sameValueOutput(ctx, position, utxo, next),
      ...validityPart(range),
    ],
    { positionId: position.id, range },
  );
}

/**
 * SetPayouts (SM-P01 to SM-P04): the lender token; only `rewards_to` and `proceeds_to` change,
 * from any state; same address, same value. On an Active with a due date the transaction must end
 * before the repay window opens (SM-P04, security review SEC-01), so it carries that upper bound
 * and is refused (`too-late`, detail `payouts`) once the window is open.
 */
export async function buildSetPayouts(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; rewardsTo: string | null; proceedsTo: string | null },
): Promise<BuiltTx> {
  checkCollateral(w);
  for (const payout of [w.rewardsTo, w.proceedsTo]) {
    const problem = payout === null ? null : payoutProblem(payout, ctx.deployment.loan.scriptHash);
    if (problem !== null) throw new YieldLoanError("bad-terms", problem, { detail: problem });
  }
  const { position, utxo } = await livePosition(ctx, w.positionId);
  const terms = { ...position.datum.terms, rewardsTo: w.rewardsTo, proceedsTo: w.proceedsTo };
  const next = { ...position.datum, terms };
  const range = await payoutsRange(ctx, position.datum);
  return build(
    ctx,
    w,
    [
      spendPosition(ctx, utxo, "setPayouts"),
      spend.pubKey({ utxo: holderUtxo(w, position.units.lender, "lender"), label: "lender token" }),
      sameValueOutput(ctx, position, utxo, next),
      ...(range === null ? [] : validityPart(range)),
    ],
    range === null ? { positionId: position.id } : { positionId: position.id, range },
  );
}

/** SM-P04: a dated Active needs an upper bound at or before `due - repay_window_ms`. */
async function payoutsRange(ctx: Ctx, datum: PositionDatum): Promise<Range | null> {
  if (datum.state !== "active" || datum.due === null) return null;
  const now = nowOf(ctx);
  const opens = datum.due - datum.clock.repayWindowMs;
  const tooLate = new YieldLoanError(
    "too-late",
    "payouts cannot change once the repay window is open",
    { detail: "payouts" },
  );
  if (now >= opens) throw tooLate;
  const [network, horizonMs] = await Promise.all([networkOf(ctx), horizonOf(ctx)]);
  try {
    return rangeUntil(network, now, Math.min(opens, now + TTL_MS), horizonMs);
  } catch {
    throw tooLate;
  }
}

/**
 * Close (SM-X01 to SM-X04, SM-S09, EC-10): from Offer or Ended; burn the state and lender tokens;
 * withdraw the whole reward balance (with the treasury share) and deregister the stake script;
 * everything goes to `to` (default: the wallet) and the deposit back to the wallet.
 */
export async function buildClose(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; to?: string },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const { position, utxo } = await livePosition(ctx, w.positionId);
  if (position.datum.state === "active") throw wrongState(position, now, "closing");
  const lenderUtxo = holderUtxo(w, position.units.lender, "lender");
  const [{ settings, utxo: settingsUtxo }, account] = await Promise.all([
    readSettings(ctx),
    readStakeAccount(ctx, position.id),
  ]);
  const parts: TxPart[] = [
    spendPosition(ctx, utxo, "close"),
    spend.pubKey({ utxo: lenderUtxo, label: "lender token" }),
    referenceInput({ utxo: settingsUtxo, label: "settings" }),
    mintPart(ctx, { [stateTokenName(position.id)]: -1n, [lenderTokenName(position.id)]: -1n }),
  ];
  if (w.to !== undefined && w.to !== w.walletAddress) {
    const value: Record<string, bigint> = { lovelace: position.lovelace };
    if (position.principalHeld > 0n) {
      value[unitOf(position.datum.terms.principal)] = position.principalHeld;
    }
    parts.push(output({ address: w.to, value, label: "everything" }));
  }
  if (account.registered) {
    if (account.withdrawable > 0n) {
      const to = w.to !== undefined && w.to !== w.walletAddress ? w.to : null;
      parts.push(...(await withdrawParts(ctx, position, settings, account.withdrawable, to)));
    }
    const { script, witness } = stakeWitness(ctx, position.id, "certify");
    parts.push(
      certificate.stakeDeregistration({
        stake: script.rewardAddress,
        witness,
        label: "deregister",
      }),
    );
  }
  return build(ctx, w, parts, { positionId: position.id });
}
