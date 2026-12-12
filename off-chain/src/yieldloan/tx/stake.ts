// The stake script's actions (spec/v1.md section 4.2): withdraw rewards, change
// the pool, change the vote. Each position's stake script is its own script,
// so it is carried inline in every transaction that runs it.
import { certificate, output, referenceInput, spend, withdrawal, type TxPart } from "@meshsdk/core";

import { nowOf, readSettings, readStakeAccount } from "../chain.js";
import { payoutTag, stakeRedeemer, treasuryTag } from "../codec.js";
import { builderData } from "../data.js";
import { YieldLoanError } from "../errors.js";
import { MIN_TREASURY_LOVELACE, treasuryShare, treasuryShareMin } from "../money.js";
import { stakeScript } from "../scripts.js";
import type { Ctx, DRep, Hex, Position, ProtocolSettings } from "../types.js";
import {
  build,
  checkCollateral,
  drepInput,
  holderUtxo,
  inlineScript,
  livePosition,
  minLovelace,
  redeemer,
  wrongState,
  type BuiltTx,
  type WalletInput,
} from "./common.js";

/** The least a tagged payee output holds; the builder's wallet covers the difference. */
export const MIN_PAYEE_LOVELACE = 1_500_000n;

/** The stake script as a certificate or withdrawal witness. */
export function stakeWitness(ctx: Ctx, id: Hex, action: "certify" | "withdraw") {
  const script = stakeScript(ctx.deployment, id);
  return {
    script,
    witness: { plutus: inlineScript(script.cbor), redeemer: redeemer(ctx, stakeRedeemer(action)) },
  };
}

/**
 * The parts that withdraw a position's whole reward balance (SM-S06 to SM-S08): the withdrawal, the
 * treasury share tagged with the stake hash (none when 0, EC-08), and with `rewards_to = Some(a)`
 * the payee output tagged with the position id (at least `amount` minus the on-chain minimum share).
 * With `rewards_to = None` and a `to`, the lender's rest (`amount` minus the share paid) goes there.
 */
export async function withdrawParts(
  ctx: Ctx,
  position: Position,
  settings: ProtocolSettings,
  amount: bigint,
  to: string | null,
): Promise<TxPart[]> {
  const { script, witness } = stakeWitness(ctx, position.id, "withdraw");
  const parts: TxPart[] = [
    withdrawal.plutus({
      script: witness.plutus,
      redeemer: witness.redeemer,
      amount,
      rewardAddress: script.rewardAddress,
      label: "withdraw",
    }),
  ];
  const treasury = {
    address: settings.treasuryAddress,
    datum: { type: "inline" as const, data: builderData(treasuryTag(script.hash)) },
    label: "treasury",
  };
  const floor = await minLovelace(ctx, { ...treasury, value: { lovelace: 1_000_000n } });
  const share = treasuryShare(
    amount,
    settings.treasuryShareBps,
    floor > MIN_TREASURY_LOVELACE ? floor : MIN_TREASURY_LOVELACE,
  );
  if (share > 0n) parts.push(output({ ...treasury, value: { lovelace: share } }));
  const payee = position.datum.terms.rewardsTo ?? to;
  if (payee !== null && amount > 0n) {
    const tagged = position.datum.terms.rewardsTo !== null;
    const due = amount - (tagged ? treasuryShareMin(amount, settings.treasuryShareBps) : share);
    const lovelace = due > MIN_PAYEE_LOVELACE ? due : MIN_PAYEE_LOVELACE;
    parts.push(
      output({
        address: payee,
        value: { lovelace },
        ...(tagged
          ? { datum: { type: "inline" as const, data: builderData(payoutTag(position.id)) } }
          : {}),
        label: "rewards",
      }),
    );
  }
  return parts;
}

/**
 * Withdraw the whole reward balance (SM-S06, SM-S07, SM-S08). `rewards_to = None`: the lender token
 * is spent from the wallet and the rest goes to `to` (default: the wallet, as change). `Some(a)`:
 * anyone may build it (a keeper); `a` gets its share, tagged.
 */
export async function buildWithdrawRewards(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; to?: string },
): Promise<BuiltTx> {
  checkCollateral(w);
  const [{ position, utxo }, { settings, utxo: settingsUtxo }, account] = await Promise.all([
    livePosition(ctx, w.positionId),
    readSettings(ctx),
    readStakeAccount(ctx, w.positionId),
  ]);
  if (!account.registered) {
    throw new YieldLoanError("wrong-state", "the stake account is not registered", {
      detail: "unregistered",
    });
  }
  const parts: TxPart[] = [
    referenceInput({ utxo, label: "position" }),
    referenceInput({ utxo: settingsUtxo, label: "settings" }),
  ];
  let to: string | null = null;
  if (position.datum.terms.rewardsTo === null) {
    parts.push(spend.pubKey({ utxo: holderUtxo(w, position.units.lender, "lender") }));
    to = w.to !== undefined && w.to !== w.walletAddress ? w.to : null;
  }
  parts.push(...(await withdrawParts(ctx, position, settings, account.withdrawable, to)));
  return build(ctx, w, parts, { positionId: position.id });
}

/** Change the pool (SM-S02): the lender token, spent from the wallet. */
export async function buildDelegatePool(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; pool: string },
): Promise<BuiltTx> {
  checkCollateral(w);
  const { position } = await livePosition(ctx, w.positionId);
  const { script, witness } = stakeWitness(ctx, position.id, "certify");
  return build(
    ctx,
    w,
    [
      spend.pubKey({ utxo: holderUtxo(w, position.units.lender, "lender") }),
      certificate.stakeDelegation({ stake: script.rewardAddress, pool: w.pool, witness }),
    ],
    { positionId: position.id },
  );
}

/** Change the vote (SM-S03): the current borrower token, the Active position read by reference. */
export async function buildDelegateVote(
  ctx: Ctx,
  w: WalletInput & { positionId: Hex; drep: DRep },
): Promise<BuiltTx> {
  checkCollateral(w);
  const { position, utxo } = await livePosition(ctx, w.positionId);
  if (position.units.borrower === null) throw wrongState(position, nowOf(ctx), "changing the vote");
  const { script, witness } = stakeWitness(ctx, position.id, "certify");
  return build(
    ctx,
    w,
    [
      referenceInput({ utxo, label: "position" }),
      spend.pubKey({ utxo: holderUtxo(w, position.units.borrower, "borrower") }),
      certificate.voteDelegation({
        stake: script.rewardAddress,
        drep: drepInput(w.drep),
        witness,
      }),
    ],
    { positionId: position.id },
  );
}
