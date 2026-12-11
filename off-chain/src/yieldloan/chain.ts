// Chain reads the builders need: the network's slot clock, the Settings UTxO
// and a position's UTxO. All through the injected fetcher.
import {
  customNetwork,
  YaciProvider,
  type IFetcher,
  type NetworkInput,
  type UTxO,
} from "@meshsdk/core";

import { parseDatum, YieldLoanError } from "./data.js";
import { decodeSettingsDatum, type ProtocolSettings } from "./datum.js";
import { decodePosition, quantityOf } from "./position.js";
import type { Network, Position, UtxoRef, YieldLoanContext } from "./types.js";

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/**
 * A fetcher over any Blockfrost-compatible base URL with no key in it, such as the backend's
 * `/api/chain` proxy. YaciProvider states no network, so a builder for any network accepts it;
 * Mesh's BlockfrostProvider claims mainnet for a bare URL.
 */
export function chainFetcher(baseUrl: string): IFetcher {
  return new YaciProvider(`${baseUrl.replace(/\/+$/, "")}/`);
}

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

/** Preprod: k = 2160, f = 0.05, one-second slots, so 3k/f slots is 36 hours. */
export const PREPROD_HORIZON_MS = 129_600_000;

/**
 * How far past the tip a node can turn a slot into POSIX time (3k/f slots).
 * A validity bound beyond it fails with PastHorizon; short devnet epochs make it small.
 */
async function devnetHorizonMs(fetcher: IFetcher): Promise<number> {
  const genesis = record(await fetcher.get("genesis"));
  const k = Number(genesis.security_param);
  const f = Number(genesis.active_slots_coefficient);
  const slotLength = Number(genesis.slot_length);
  if (![k, f, slotLength].every((n) => Number.isFinite(n) && n > 0)) {
    throw new YieldLoanError("the devnet's genesis has no security parameter");
  }
  return Math.floor(((3 * k) / f) * slotLength * 1000);
}

export async function horizonOf(ctx: YieldLoanContext): Promise<number> {
  if (ctx.horizonMs !== undefined) return ctx.horizonMs;
  return ctx.network === "preprod" ? PREPROD_HORIZON_MS : devnetHorizonMs(ctx.fetcher);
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
