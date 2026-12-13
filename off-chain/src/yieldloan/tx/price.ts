// Price record txs (spec/v1.md 4.3, SM-PR01, SM-PR02), via `@contracts-library/meshjs`.
import { applyRedeemer, proposalTiming, proposeRedeemer } from "@contracts-library/meshjs";
import {
  guard,
  output,
  spend,
  withdrawal,
  type Data,
  type RedeemerContext,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";

import { horizonOf, networkOf, nowOf, readPrice } from "../chain.js";
import { encodePriceRecord, encodeSettingsDatum } from "../codec.js";
import { builderData } from "../data.js";
import { YieldLoanError } from "../errors.js";
import { priceRecordProblem } from "../rules.js";
import { UNIT_REDEEMER } from "../scripts.js";
import type { AdminScript, Ctx, Hex, PriceRecord } from "../types.js";
import { LAG_MS, rangeOf, usableHorizonMs } from "../validity.js";
import {
  build,
  checkCollateral,
  DECLARED_BUDGET,
  minLovelace,
  validityPart,
  type BuiltTx,
  type WalletInput,
} from "./common.js";

const PRICE_OUTPUT = "price";
/** Proposal validity; short so the updater can apply sooner. */
export const PROPOSE_TTL_MS = 90_000;

export type Instance = "price" | "settings";

function instanceScript(ctx: Ctx, which: Instance) {
  const { referenceScript, scriptHash } = ctx.deployment[which];
  if (referenceScript === undefined) {
    throw new YieldLoanError("not-deployed", `the deployment has no ${which} reference script`);
  }
  return { reference: referenceScript, scriptHash, version: "V3" as const };
}

/** The admin governing `which`: price record by `priceAdmin` (else the protocol admin). */
export function adminOf(ctx: Ctx, which: Instance): AdminScript {
  return which === "price"
    ? (ctx.deployment.priceAdmin ?? ctx.deployment.admin)
    : ctx.deployment.admin;
}

/** The admin's approval: a withdraw-zero from its script, and each signer as a required signer. */
export function adminParts(ctx: Ctx, signers: Hex[], which: Instance = "settings"): TxPart[] {
  const { scriptHash, rewardAddress, referenceScript, threshold } = adminOf(ctx, which);
  if (signers.length < threshold) {
    const detail = `${String(threshold)} admin signatures are needed`;
    throw new YieldLoanError("bad-terms", detail, { detail });
  }
  return [
    withdrawal.plutus({
      script: { reference: referenceScript, scriptHash, version: "V3" },
      redeemer: {
        data: builderData(UNIT_REDEEMER),
        ...(ctx.evaluator === null ? { exUnits: DECLARED_BUDGET } : {}),
      },
      amount: 0n,
      rewardAddress,
      label: "admin",
    }),
    ...signers.map((keyHash) => guard.pubKey({ keyHash, label: "admin signer" })),
  ];
}

export function spendInstance(
  ctx: Ctx,
  which: Instance,
  utxo: UTxO,
  data: (tx: RedeemerContext) => Data,
): TxPart {
  return spend.plutus({
    utxo,
    script: instanceScript(ctx, which),
    redeemer: { data, ...(ctx.evaluator === null ? { exUnits: DECLARED_BUDGET } : {}) },
    datum: "inline",
    label: which === "price" ? "price record" : "settings",
  });
}

const spendPrice = (ctx: Ctx, utxo: UTxO, data: (tx: RedeemerContext) => Data): TxPart =>
  spendInstance(ctx, "price", utxo, data);

/** The continuing record, topped up to the new datum's min-ADA (a proposal is larger). */
export async function instanceOutput(
  ctx: Ctx,
  utxo: UTxO,
  datum: ReturnType<typeof encodeSettingsDatum>,
  label: string,
): Promise<TxPart> {
  const value: Record<string, bigint> = {};
  for (const a of utxo.output.amount) value[a.unit] = (value[a.unit] ?? 0n) + BigInt(a.quantity);
  const params = {
    address: utxo.output.address,
    value,
    datum: { type: "inline" as const, data: builderData(datum) },
    label,
  };
  const needed = await minLovelace(ctx, params);
  if ((value.lovelace ?? 0n) < needed) value.lovelace = needed;
  return output(params);
}

const priceOutput = (
  ctx: Ctx,
  utxo: UTxO,
  datum: ReturnType<typeof encodeSettingsDatum>,
): Promise<TxPart> => instanceOutput(ctx, utxo, datum, PRICE_OUTPUT);

/** Propose (SM-PR02): `next_apply >= upper + apply_delay_ms`. */
export async function buildProposePrice(
  ctx: Ctx,
  w: WalletInput & { record: PriceRecord; signers: Hex[] },
): Promise<BuiltTx> {
  checkCollateral(w);
  const problem = priceRecordProblem(w.record);
  if (problem !== null) throw new YieldLoanError("bad-terms", problem, { detail: problem });
  const now = nowOf(ctx);
  const [{ utxo, price }, network, horizonMs] = await Promise.all([
    readPrice(ctx),
    networkOf(ctx),
    horizonOf(ctx),
  ]);
  if (price.num === w.record.num && price.den === w.record.den && price.asOf === w.record.asOf) {
    throw new YieldLoanError("bad-terms", "the proposal equals the current price", {
      detail: "nothing changes",
    });
  }
  const ttlMs = Math.min(PROPOSE_TTL_MS, usableHorizonMs(horizonMs));
  const timing = proposalTiming({
    validFrom: now - LAG_MS,
    applyDelay: ctx.deployment.price.applyDelayMs,
    ttlMs: ttlMs + LAG_MS,
  });
  const range = rangeOf(network, now - LAG_MS, timing.untilMs);
  const datum = encodeSettingsDatum(
    encodePriceRecord(price),
    encodePriceRecord(w.record),
    timing.nextApply,
  );
  return build(
    ctx,
    w,
    [
      spendPrice(ctx, utxo, (tx) => proposeRedeemer(tx.output(PRICE_OUTPUT))),
      await priceOutput(ctx, utxo, datum),
      ...adminParts(ctx, w.signers, "price"),
      ...validityPart(range),
    ],
    { positionId: "", range },
  );
}

/** Apply (SM-PR02): at or after `next_apply`, `current` becomes the proposal. */
export async function buildApplyPrice(
  ctx: Ctx,
  w: WalletInput & { signers: Hex[] },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const [{ utxo, next, nextApply }, network] = await Promise.all([readPrice(ctx), networkOf(ctx)]);
  if (next === null || nextApply === null) {
    throw new YieldLoanError("wrong-state", "no price proposal is pending", { detail: "settled" });
  }
  const range = rangeOf(network, Math.max(nextApply, now - LAG_MS), null);
  if ((range.validFrom ?? nextApply) > now) {
    throw new YieldLoanError("too-early", "the proposal cannot be applied yet", {
      retryAt: range.validFrom,
    });
  }
  return build(
    ctx,
    w,
    [
      spendPrice(ctx, utxo, (tx) => applyRedeemer(tx.output(PRICE_OUTPUT))),
      await priceOutput(ctx, utxo, encodeSettingsDatum(encodePriceRecord(next))),
      ...adminParts(ctx, w.signers, "price"),
      ...validityPart(range),
    ],
    { positionId: "", range },
  );
}
