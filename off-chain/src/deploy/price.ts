// Node-only: the price updater (spec/v1.md section 4.3). Quotes ADA/USD from
// at least two public sources, takes the median, and proposes or applies the
// admin price record through the SDK builders. The decision is the pure
// `priceDecision` (src/yieldloan/updater.ts); this file only does I/O.
import { deserializeAddress, type MeshWallet } from "@meshsdk/core";

import { nowOf, readPrice } from "../yieldloan/chain.js";
import { PRICE_MOVE_BPS, PRICE_REFRESH_MS } from "../yieldloan/presets.js";
import { pickCollateral, type BuiltTx } from "../yieldloan/tx/common.js";
import { buildApplyPrice, buildProposePrice } from "../yieldloan/tx/price.js";
import { medianUsd, priceDecision, recordFromUsd, type PriceAction } from "../yieldloan/updater.js";
import type { Ctx, PriceRecord } from "../yieldloan/types.js";

export type FetchJson = (url: string) => Promise<unknown>;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** Each source: its URL and how to read the ADA/USD price out of its JSON. */
export const PRICE_SOURCES: Record<string, { url: string; read: (json: unknown) => number }> = {
  coingecko: {
    url: "https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd",
    read: (json) => Number(record(record(json).cardano).usd),
  },
  binance: {
    url: "https://api.binance.com/api/v3/ticker/price?symbol=ADAUSDT",
    read: (json) => Number(record(json).price),
  },
  kraken: {
    url: "https://api.kraken.com/0/public/Ticker?pair=ADAUSD",
    read: (json) => {
      const pair = Object.values(record(record(json).result))[0];
      const close = record(pair).c;
      return Array.isArray(close) ? Number(close[0]) : Number.NaN;
    },
  },
};

const fetchJson: FetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${String(response.status)}`);
  return response.json();
};

/**
 * The median ADA/USD over `sources`; null when fewer than two answer with a usable number. A
 * failing source is skipped, never fatal.
 */
export async function fetchAdaUsd(
  sources: string[],
  get: FetchJson = fetchJson,
): Promise<number | null> {
  const quotes = await Promise.all(
    sources.map(async (name) => {
      const source = PRICE_SOURCES[name];
      if (source === undefined) return Number.NaN;
      try {
        return source.read(await get(source.url));
      } catch {
        return Number.NaN;
      }
    }),
  );
  return medianUsd(quotes);
}

export interface UpdaterDeps {
  ctx: Ctx;
  wallet: MeshWallet;
  /** The quote, in USD per ADA; null when the sources disagree or fail. */
  quote: () => Promise<number | null>;
  decimals: number;
  submit: (tx: BuiltTx) => Promise<string>;
}

/** One updater round: read the record, decide, build, submit. Returns what it did. */
export async function updatePriceOnce(
  deps: UpdaterDeps,
): Promise<{ action: PriceAction["action"]; txHash?: string; record?: PriceRecord }> {
  const now = nowOf(deps.ctx);
  const state = await readPrice(deps.ctx);
  const usd = state.next === null ? await deps.quote() : null;
  // Back-date asOf a little: the record must be at or before the Take's lower bound.
  const quote = usd === null ? null : recordFromUsd(usd, deps.decimals, now - 30_000);
  const decision = priceDecision(state, quote, now, {
    moveBps: PRICE_MOVE_BPS,
    refreshMs: PRICE_REFRESH_MS,
  });
  if (decision.action === "none") return { action: "none" };
  const walletAddress = await deps.wallet.getChangeAddress();
  const walletUtxos = await deps.wallet.getUtxos();
  const collateralUtxo = pickCollateral(walletUtxos);
  const signer = deserializeAddress(walletAddress).pubKeyHash;
  const w = { walletAddress, walletUtxos, collateralUtxo, signers: [signer] };
  if (decision.action === "apply") {
    const txHash = await deps.submit(await buildApplyPrice(deps.ctx, w));
    return { action: "apply", txHash };
  }
  const txHash = await deps.submit(
    await buildProposePrice(deps.ctx, { ...w, record: decision.record }),
  );
  return { action: "propose", txHash, record: decision.record };
}
