// Chain reads the builders need: the network's slot clock, the Settings UTxO
// and a position's UTxO. All through the injected fetcher.
import { customNetwork, type IFetcher, type NetworkInput, type UTxO } from "@meshsdk/core";

import { parseDatum, YieldLoanError } from "./data.js";
import { decodeSettingsDatum, type ProtocolSettings } from "./datum.js";
import { decodePosition, quantityOf } from "./position.js";
import type { Position, UtxoRef, YieldLoanContext } from "./types.js";

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** A devnet restarts with a new genesis, so its clock is read from the chain. */
async function devnetConfig(fetcher: IFetcher): Promise<NetworkInput> {
  const block = record(await fetcher.get("blocks/latest"));
  const slot = Number(block.slot);
  const time = Number(block.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new YieldLoanError("the devnet returned no latest block to read its slot clock from");
  }
  // Yaci DevKit's default: one-second slots, no Byron era.
  const slotLengthMs = 1000;
  return customNetwork({
    name: "devnet",
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength: 600,
  });
}

export async function networkOf(ctx: YieldLoanContext): Promise<NetworkInput> {
  if (ctx.networkConfig !== undefined) return ctx.networkConfig;
  return ctx.network === "preprod" ? "preprod" : devnetConfig(ctx.fetcher);
}

export async function fetchUtxo(fetcher: IFetcher, ref: UtxoRef): Promise<UTxO> {
  const found = (await fetcher.fetchUTxOs(ref.txHash, ref.outputIndex)).find(
    (u) => u.input.outputIndex === ref.outputIndex,
  );
  if (found === undefined) {
    throw new YieldLoanError(`UTxO ${ref.txHash}#${String(ref.outputIndex)} is spent or unknown`);
  }
  return found;
}

/** The Settings UTxO, authenticated by its NFT (spec/yieldloan.md, Settings value). */
export async function readSettings(
  ctx: YieldLoanContext,
): Promise<{ utxo: UTxO; settings: ProtocolSettings }> {
  const { policyId, tokenName, utxo: ref } = ctx.deployment.settings;
  const utxo = await fetchUtxo(ctx.fetcher, ref);
  const cbor = utxo.output.plutusData;
  if (quantityOf(utxo, policyId + tokenName) !== 1n || cbor === undefined) {
    throw new YieldLoanError("the Settings UTxO does not hold the Settings NFT");
  }
  return { utxo, settings: decodeSettingsDatum(parseDatum(cbor)) };
}

/** The position's UTxO as the chain holds it now, re-decoded so a stale view is caught. */
export async function readPosition<K extends Position["kind"]>(
  ctx: YieldLoanContext,
  position: Position,
  kind: K,
): Promise<{ utxo: UTxO; position: Extract<Position, { kind: K }> }> {
  const utxo = await fetchUtxo(ctx.fetcher, position.utxo);
  const current = decodePosition(utxo, ctx.deployment);
  if (current?.kind !== kind || current.name !== position.name) {
    throw new YieldLoanError(`${position.name} is not an ${kind} position`);
  }
  return { utxo, position: current as Extract<Position, { kind: K }> };
}
