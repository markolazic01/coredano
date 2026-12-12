// Settings changes (spec/v1.md UC10, interface request IR-3): propose a new
// `ProtocolSettings` value (pause, bounds, treasury), then apply it at or after
// `next_apply`. Settings is a ContractsLibrary Settings instance governed by the
// same admin script as the price record (SM-ST02), so the transactions mirror
// the price record's.
import { applyRedeemer, proposalTiming, proposeRedeemer } from "@contracts-library/meshjs";

import { horizonOf, networkOf, nowOf, readSettingsProposal } from "../chain.js";
import { encodeProtocolSettings, encodeSettingsDatum } from "../codec.js";
import { YieldLoanError } from "../errors.js";
import { settingsProblem } from "../rules.js";
import type { Ctx, Hex, ProtocolSettings } from "../types.js";
import { LAG_MS, rangeOf, usableHorizonMs } from "../validity.js";
import { build, checkCollateral, validityPart, type BuiltTx, type WalletInput } from "./common.js";
import { adminParts, instanceOutput, PROPOSE_TTL_MS, spendInstance } from "./price.js";

const SETTINGS_OUTPUT = "settings";

/** The instance's apply delay: its own when the deployment names it, else the price record's. */
const applyDelayOf = (ctx: Ctx): number =>
  ctx.deployment.settings.applyDelayMs ?? ctx.deployment.price.applyDelayMs;

/**
 * Propose (SM-ST02): keep `current`, set `next = settings` and `next_apply` to the range's end plus
 * the apply delay. `bad-terms` for a value the validator would not admit (SM-ST01) or no change.
 */
export async function buildProposeSettings(
  ctx: Ctx,
  w: WalletInput & { settings: ProtocolSettings; signers: Hex[] },
): Promise<BuiltTx> {
  checkCollateral(w);
  const problem = settingsProblem(w.settings);
  if (problem !== null) throw new YieldLoanError("bad-terms", problem, { detail: problem });
  const now = nowOf(ctx);
  const [{ utxo, settings }, network, horizonMs] = await Promise.all([
    readSettingsProposal(ctx),
    networkOf(ctx),
    horizonOf(ctx),
  ]);
  const encode = (s: ProtocolSettings) => encodeProtocolSettings(s, ctx.deployment.network);
  const text = (s: ProtocolSettings) =>
    JSON.stringify(encode(s), (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  if (text(settings) === text(w.settings)) {
    throw new YieldLoanError("bad-terms", "the proposal equals the current Settings", {
      detail: "nothing changes",
    });
  }
  const ttlMs = Math.min(PROPOSE_TTL_MS, usableHorizonMs(horizonMs));
  const timing = proposalTiming({
    validFrom: now - LAG_MS,
    applyDelay: applyDelayOf(ctx),
    ttlMs: ttlMs + LAG_MS,
  });
  const range = rangeOf(network, now - LAG_MS, timing.untilMs);
  const datum = encodeSettingsDatum(encode(settings), encode(w.settings), timing.nextApply);
  return build(
    ctx,
    w,
    [
      spendInstance(ctx, "settings", utxo, (tx) => proposeRedeemer(tx.output(SETTINGS_OUTPUT))),
      await instanceOutput(ctx, utxo, datum, SETTINGS_OUTPUT),
      ...adminParts(ctx, w.signers),
      ...validityPart(range),
    ],
    { positionId: "", range },
  );
}

/** Apply (SM-ST02): at or after `next_apply`, `current` becomes the proposal. */
export async function buildApplySettings(
  ctx: Ctx,
  w: WalletInput & { signers: Hex[] },
): Promise<BuiltTx> {
  checkCollateral(w);
  const now = nowOf(ctx);
  const [{ utxo, next, nextApply }, network] = await Promise.all([
    readSettingsProposal(ctx),
    networkOf(ctx),
  ]);
  if (next === null || nextApply === null) {
    throw new YieldLoanError("wrong-state", "no Settings proposal is pending", {
      detail: "settled",
    });
  }
  const range = rangeOf(network, Math.max(nextApply, now - LAG_MS), null);
  if ((range.validFrom ?? nextApply) > now) {
    throw new YieldLoanError("too-early", "the proposal cannot be applied yet", {
      retryAt: range.validFrom,
    });
  }
  const datum = encodeSettingsDatum(encodeProtocolSettings(next, ctx.deployment.network));
  return build(
    ctx,
    w,
    [
      spendInstance(ctx, "settings", utxo, (tx) => applyRedeemer(tx.output(SETTINGS_OUTPUT))),
      await instanceOutput(ctx, utxo, datum, SETTINGS_OUTPUT),
      ...adminParts(ctx, w.signers),
      ...validityPart(range),
    ],
    { positionId: "", range },
  );
}
