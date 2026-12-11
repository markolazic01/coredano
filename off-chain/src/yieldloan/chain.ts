// Chain reads the builders need: the network's slot clock, the Settings UTxO
// and a position's UTxO. All through the injected fetcher.
import { customNetwork, type IFetcher, type NetworkInput, type UTxO } from "@meshsdk/core";

import { parseDatum, YieldLoanError } from "./data.js";
import { decodeSettingsDatum, type ProtocolSettings } from "./datum.js";
import { decodePosition, quantityOf } from "./position.js";
import type { Network, Position, UtxoRef, YieldLoanContext } from "./types.js";

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** A devnet restarts with a new genesis, so its clock is read from the chain. */
async function devnetConfig(fetcher: IFetcher): Promise<NetworkInput> {
  const genesis = record(await fetcher.get("genesis"));
  const systemStart = Number(genesis.system_start);
  const slotLength = Number(genesis.slot_length);
  const epochLength = Number(genesis.epoch_length);
  if (![systemStart, slotLength, epochLength].every((n) => Number.isFinite(n) && n > 0)) {
    throw new YieldLoanError("the devnet's genesis has no slot clock");
  }
  return customNetwork({
    name: "devnet",
    systemStart: systemStart * 1000,
    slotLengthMs: slotLength * 1000,
    epochLength,
  });
}

/** The network a builder needs: preprod by name, a devnet with its clock read from the chain. */
export async function networkFor(network: Network, fetcher: IFetcher): Promise<NetworkInput> {
  return network === "preprod" ? "preprod" : devnetConfig(fetcher);
}

export async function networkOf(ctx: YieldLoanContext): Promise<NetworkInput> {
  return ctx.networkConfig ?? networkFor(ctx.network, ctx.fetcher);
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
