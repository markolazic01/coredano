// Chain reads (INTERFACES.md section 3.3): Settings, the price record, a
// position and its stake account, all through the injected fetcher. Settings
// and the price record are found by their NFT, never by a stored reference:
// propose and apply move them.
import {
  customNetwork,
  YaciProvider,
  type IFetcher,
  type NetworkInput,
  type UTxO,
} from "@meshsdk/core";

import {
  decodePositionDatum,
  decodePriceRecord,
  decodeProtocolSettings,
  decodeSettingsDatum,
} from "./codec.js";
import { addressCredentials, parseDatum } from "./data.js";
import { DataError, YieldLoanError } from "./errors.js";
import { borrowerTokenName, lenderTokenName, positionIdOfName, stateTokenName } from "./ids.js";
import { positionAddress, stakeScript } from "./scripts.js";
import type {
  Ctx,
  Deployment,
  Hex,
  Network,
  Position,
  PriceRecord,
  ProtocolSettings,
  Unit,
} from "./types.js";

/**
 * A fetcher over any Blockfrost-compatible base URL with no key in it, such as the backend's
 * `/api/chain` proxy. YaciProvider states no network, so a builder for any network accepts it.
 */
export function chainFetcher(baseUrl: string): IFetcher {
  return new YaciProvider(`${baseUrl.replace(/\/+$/, "")}/`);
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

async function genesis(fetcher: IFetcher): Promise<Record<string, unknown>> {
  try {
    return record(await fetcher.get("genesis"));
  } catch (cause) {
    throw new YieldLoanError("chain", "the chain's genesis is unreachable", { cause });
  }
}

/** A devnet restarts with a new genesis, so its clock is read from the chain. */
async function devnetConfig(fetcher: IFetcher): Promise<NetworkInput> {
  const g = await genesis(fetcher);
  const systemStart = Number(g.system_start);
  const slotLength = Number(g.slot_length);
  const epochLength = Number(g.epoch_length);
  if (![systemStart, slotLength, epochLength].every((n) => Number.isFinite(n) && n > 0)) {
    throw new YieldLoanError("chain", "the devnet's genesis has no slot clock");
  }
  return customNetwork({
    name: "devnet",
    systemStart: systemStart * 1000,
    slotLengthMs: slotLength * 1000,
    epochLength,
  });
}

/** 3k/f slots of one second: preprod k = 2160, preview k = 432, f = 0.05. */
export const HORIZON_MS: Record<Exclude<Network, "devnet">, number> = {
  preprod: 129_600_000,
  preview: 25_920_000,
};

async function devnetHorizonMs(fetcher: IFetcher): Promise<number> {
  const g = await genesis(fetcher);
  const k = Number(g.security_param);
  const f = Number(g.active_slots_coefficient);
  const slotLength = Number(g.slot_length);
  if (![k, f, slotLength].every((n) => Number.isFinite(n) && n > 0)) {
    throw new YieldLoanError("chain", "the devnet's genesis has no security parameter");
  }
  return Math.floor(((3 * k) / f) * slotLength * 1000);
}

/** How far past the tip a node can turn a slot into POSIX time (3k/f slots). */
export async function horizonOf(ctx: Ctx): Promise<number> {
  if (ctx.horizonMs !== undefined) return ctx.horizonMs;
  return ctx.network === "devnet" ? devnetHorizonMs(ctx.fetcher) : HORIZON_MS[ctx.network];
}

/** The network a builder needs: public ones by name, a devnet with its clock read from the chain. */
export async function networkFor(network: Network, fetcher: IFetcher): Promise<NetworkInput> {
  return network === "devnet" ? devnetConfig(fetcher) : network;
}

export async function networkOf(ctx: Ctx): Promise<NetworkInput> {
  return ctx.networkConfig ?? networkFor(ctx.network, ctx.fetcher);
}

export const nowOf = (ctx: Ctx): number => (ctx.now ?? Date.now)();

/** The quantity of `unit` in a UTxO. */
export function quantityOf(utxo: UTxO, unit: Unit): bigint {
  return utxo.output.amount
    .filter((a) => a.unit === unit)
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
}

/** The units under `policyId` a UTxO holds, with their quantities. */
function tokensUnder(utxo: UTxO, policyId: Hex): { name: Hex; quantity: bigint }[] {
  return utxo.output.amount
    .filter((a) => a.unit !== "lovelace" && a.unit.startsWith(policyId))
    .map((a) => ({ name: a.unit.slice(policyId.length), quantity: BigInt(a.quantity) }));
}

async function chainCall<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (cause) {
    if (cause instanceof YieldLoanError) throw cause;
    throw new YieldLoanError("chain", `the chain did not answer: ${what}`, { cause });
  }
}

/** The one unspent UTxO holding an NFT at an address; `not-deployed` without one. */
async function holderOf(ctx: Ctx, address: string, unit: Unit, what: string): Promise<UTxO> {
  const found = await chainCall(what, () => ctx.fetcher.fetchAddressUTxOs(address, unit));
  const holders = found.filter((u) => quantityOf(u, unit) === 1n);
  const [utxo] = holders;
  if (utxo === undefined || holders.length > 1) {
    throw new YieldLoanError("not-deployed", `no single unspent UTxO holds the ${what} NFT`);
  }
  return utxo;
}

function inlineDatum(utxo: UTxO): ReturnType<typeof parseDatum> {
  const cbor = utxo.output.plutusData;
  if (cbor === undefined) throw new DataError("no inline datum");
  return parseDatum(cbor);
}

/** The Settings value of a UTxO holding the Settings NFT; null for anything else. */
export function decodeSettings(utxo: UTxO, deployment: Deployment): ProtocolSettings | null {
  const unit = deployment.settings.policyId + deployment.settings.tokenName;
  if (quantityOf(utxo, unit) !== 1n) return null;
  try {
    return decodeProtocolSettings(
      decodeSettingsDatum(inlineDatum(utxo)).current,
      deployment.network,
    );
  } catch {
    return null;
  }
}

/** The current price of a UTxO holding the price NFT; null for anything else. */
export function decodePrice(utxo: UTxO, deployment: Deployment): PriceRecord | null {
  const unit = deployment.price.policyId + deployment.price.tokenName;
  if (quantityOf(utxo, unit) !== 1n) return null;
  try {
    return decodePriceRecord(decodeSettingsDatum(inlineDatum(utxo)).current);
  } catch {
    return null;
  }
}

/** Settings, by its NFT; `not-deployed` when there is none or it does not decode. */
export async function readSettings(ctx: Ctx): Promise<{ settings: ProtocolSettings; utxo: UTxO }> {
  const { address, policyId, tokenName } = ctx.deployment.settings;
  const utxo = await holderOf(ctx, address, policyId + tokenName, "Settings");
  const settings = decodeSettings(utxo, ctx.deployment);
  if (settings === null)
    throw new YieldLoanError("not-deployed", "the Settings datum is malformed");
  return { settings, utxo };
}

/** Settings with its pending proposal, if any (UC10, IR-3: propose and apply). */
export async function readSettingsProposal(ctx: Ctx): Promise<{
  settings: ProtocolSettings;
  utxo: UTxO;
  next: ProtocolSettings | null;
  nextApply: number | null;
}> {
  const { settings, utxo } = await readSettings(ctx);
  try {
    const datum = decodeSettingsDatum(inlineDatum(utxo));
    return {
      settings,
      utxo,
      next: datum.next === null ? null : decodeProtocolSettings(datum.next, ctx.deployment.network),
      nextApply: datum.nextApply,
    };
  } catch (cause) {
    throw new YieldLoanError("not-deployed", "the Settings proposal is malformed", { cause });
  }
}

/** The price record, by its NFT, with the pending proposal if any. */
export async function readPrice(ctx: Ctx): Promise<{
  price: PriceRecord;
  utxo: UTxO;
  next: PriceRecord | null;
  nextApply: number | null;
}> {
  const { address, policyId, tokenName } = ctx.deployment.price;
  const utxo = await holderOf(ctx, address, policyId + tokenName, "price");
  try {
    const datum = decodeSettingsDatum(inlineDatum(utxo));
    return {
      price: decodePriceRecord(datum.current),
      utxo,
      next: datum.next === null ? null : decodePriceRecord(datum.next),
      nextApply: datum.nextApply,
    };
  } catch (cause) {
    throw new YieldLoanError("not-deployed", "the price record's datum is malformed", { cause });
  }
}

/**
 * A position from a UTxO, or null for anything that is not an authentic position: exactly one
 * token of the loan policy, a state token, at the address its state requires, with an inline
 * datum that decodes.
 */
export function decodePosition(utxo: UTxO, deployment: Deployment): Position | null {
  const policy = deployment.loan.policyId;
  const tokens = tokensUnder(utxo, policy);
  const [state] = tokens;
  if (tokens.length !== 1 || state?.quantity !== 1n) return null;
  const id = positionIdOfName(state.name);
  if (id === null || !state.name.startsWith("00")) return null;
  let datum;
  try {
    const { payment } = addressCredentials(utxo.output.address);
    if (payment.type !== "script" || payment.hash !== deployment.loan.scriptHash) return null;
    datum = decodePositionDatum(inlineDatum(utxo), deployment.network);
  } catch {
    return null;
  }
  if (utxo.output.address !== positionAddress(deployment, id, datum.state)) return null;
  const lovelace = quantityOf(utxo, "lovelace");
  const principalHeld = quantityOf(
    utxo,
    datum.terms.principal.policyId + datum.terms.principal.assetName,
  );
  // Ended(Collateral) does not record the collateral: its reserve is not known from the UTxO.
  const reserveLovelace =
    datum.state === "active"
      ? lovelace - datum.collateralLovelace
      : datum.state === "ended" && datum.holds === "collateral"
        ? 0n
        : lovelace;
  const stake = stakeScript(deployment, id);
  return {
    id,
    utxo: { ...utxo.input },
    address: utxo.output.address,
    datum,
    lovelace,
    principalHeld,
    reserveLovelace,
    units: {
      state: policy + stateTokenName(id),
      lender: policy + lenderTokenName(id),
      borrower: datum.state === "active" ? policy + borrowerTokenName(id, datum.cycle) : null,
    },
    stake: { scriptHash: stake.hash, rewardAddress: stake.rewardAddress },
  };
}

/** The live position UTxO holding the state token, re-read from the chain; null once closed. */
export async function readPositionUtxo(
  ctx: Ctx,
  id: Hex,
): Promise<{ position: Position; utxo: UTxO } | null> {
  const unit = ctx.deployment.loan.policyId + stateTokenName(id);
  const addresses = [
    positionAddress(ctx.deployment, id, "offer"),
    positionAddress(ctx.deployment, id, "active"),
  ];
  for (const address of addresses) {
    const found = await chainCall("position", () => ctx.fetcher.fetchAddressUTxOs(address, unit));
    for (const utxo of found) {
      const position = decodePosition(utxo, ctx.deployment);
      if (position?.id === id) return { position, utxo };
    }
  }
  return null;
}

export async function readPosition(ctx: Ctx, id: Hex): Promise<Position | null> {
  return (await readPositionUtxo(ctx, id))?.position ?? null;
}

/** The position's stake account; an account the indexer does not know is unregistered. */
export async function readStakeAccount(
  ctx: Ctx,
  id: Hex,
): Promise<{
  registered: boolean;
  withdrawable: bigint;
  pool: string | null;
  drep: string | null;
}> {
  const { rewardAddress } = stakeScript(ctx.deployment, id);
  try {
    const info = await ctx.fetcher.fetchAccountInfo(rewardAddress);
    return {
      registered: info.active,
      withdrawable: BigInt(info.rewards || "0"),
      pool: info.poolId ?? null,
      drep: info.drep ?? null,
    };
  } catch {
    return { registered: false, withdrawable: 0n, pool: null, drep: null };
  }
}
