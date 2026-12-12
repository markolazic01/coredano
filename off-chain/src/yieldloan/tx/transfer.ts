// Transfer a side (UC9): a plain payment of one lender or borrower token. The
// new holder has that side's rights at once; custom payouts keep paying the
// old address until the lender side changes them.
import { output } from "@meshsdk/core";

import { YieldLoanError } from "../errors.js";
import { positionIdOfName } from "../ids.js";
import type { Ctx, Hex, Unit } from "../types.js";
import { build, holderUtxo, type BuiltTx, type WalletInput } from "./common.js";

/**
 * `positionId` is read from a lender token's name; a borrower token's name cannot be inverted, so
 * give it (the backend knows it from the Take) or it is reported as "".
 */
export async function buildTransfer(
  ctx: Ctx,
  w: WalletInput & { unit: Unit; to: string; positionId?: Hex },
): Promise<BuiltTx> {
  const policy = ctx.deployment.loan.policyId;
  if (!w.unit.startsWith(policy) || w.unit.length !== policy.length + 58) {
    throw new YieldLoanError("bad-terms", "only a lender or borrower token can be transferred", {
      detail: "not a position token",
    });
  }
  const name = w.unit.slice(policy.length);
  const side = name.startsWith("01") ? "lender" : name.startsWith("02") ? "borrower" : null;
  if (side === null) {
    throw new YieldLoanError("bad-terms", "the state token never leaves the script", {
      detail: "not a position token",
    });
  }
  const tokenUtxo = holderUtxo(w, w.unit, side);
  const positionId = w.positionId ?? (side === "lender" ? (positionIdOfName(name) ?? "") : "");
  return build(ctx, w, [output({ address: w.to, value: { [w.unit]: 1n }, label: "transfer" })], {
    positionId,
    scripts: false,
    extraInputs: [tokenUtxo],
  });
}
