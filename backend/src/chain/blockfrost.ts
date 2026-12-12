import { z } from "zod";
import {
  parseAddress,
  scriptAddress,
  scriptCredential,
  type Credential,
} from "../cardano/address.js";
import {
  ChainError,
  type Block,
  type ChainReader,
  type ChainUtxo,
  type DelegationChange,
  type EpochReward,
  type EpochStake,
  type PoolInfo,
  type StakeAccount,
  type TxPoint,
  type UtxoRef,
} from "./types.js";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface BlockfrostOptions {
  /** A Blockfrost-compatible base URL: Yaci's `/api/v1/`, Demeter or Blockfrost. */
  baseUrl: string;
  projectId?: string | undefined;
  fetch?: Fetch;
  pageSize?: number;
  /** Page size of the script transactions scanned when `consumed_by_tx` is unavailable. */
  spentScanDepth?: number;
  /** Ask for the script's UTxOs by address, not by script credential (Yaci Store). */
  byAddress?: boolean;
  /** Give up on an upstream request after this long, so a silent upstream can't hang the indexer. */
  timeoutMs?: number;
}

const MAX_PAGES = 1000;
const POOL_CONCURRENCY = 4;
const ERROR_SNIPPET = 300;

const blockSchema = z.object({
  hash: z.string(),
  height: z.number().int(),
  slot: z.number().int(),
  time: z.number(),
});
const utxoSchema = z.object({
  tx_hash: z.string(),
  output_index: z.number().int(),
  address: z.string(),
  amount: z.array(z.object({ unit: z.string(), quantity: z.string() })),
  data_hash: z.string().nullish(),
  inline_datum: z.string().nullish(),
  reference_script_hash: z.string().nullish(),
});
const txSchema = z.object({
  hash: z.string(),
  slot: z.number().int(),
  block_height: z.number().int(),
  /** Yaci Store leaves it out; the block then has it. */
  block_time: z.number().optional(),
});
const amountSchema = z.array(z.object({ unit: z.string(), quantity: z.string() }));
const txIoSchema = z.object({
  tx_hash: z.string().optional(),
  output_index: z.number().int(),
  address: z.string().optional(),
  amount: amountSchema.optional(),
  data_hash: z.string().nullish(),
  inline_datum: z.string().nullish(),
  reference_script_hash: z.string().nullish(),
  /** Blockfrost flags; Yaci Store lists only spent inputs. */
  collateral: z.boolean().optional(),
  reference: z.boolean().optional(),
  consumed_by_tx: z.string().nullish(),
});
const txUtxosSchema = z.object({
  inputs: z.array(txIoSchema),
  outputs: z.array(txIoSchema),
});
const addressTxsSchema = z.array(z.object({ tx_hash: z.string() }));
const poolIdsSchema = z.array(z.string());
const poolHistorySchema = z.array(
  z.object({ epoch: z.number().int(), active_stake: z.string(), rewards: z.string() }),
);
// Blockfrost sends amounts as strings, Yaci Store as JSON numbers.
const lovelaceSchema = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]);
const accountRewardsSchema = z.array(z.object({ epoch: z.number().int(), amount: lovelaceSchema }));
const holdersSchema = z.array(z.object({ address: z.string(), quantity: lovelaceSchema }));
const accountSchema = z.object({
  /** Blockfrost only: whether the stake credential is registered. */
  active: z.boolean().optional(),
  pool_id: z.string().nullish(),
  /** Blockfrost only: drep_always_abstain, drep_always_no_confidence or drep1... */
  drep_id: z.string().nullish(),
  withdrawable_amount: lovelaceSchema,
});
const withdrawalsSchema = z.array(z.object({ tx_hash: z.string(), amount: lovelaceSchema }));
const poolDelegationsSchema = z.array(z.object({ tx_hash: z.string(), pool_id: z.string() }));
/** Yaci Store `/governance/delegation-votes/address/{stake}`. */
const voteDelegationsSchema = z.array(
  z.object({
    tx_hash: z.string(),
    drep_type: z.string(),
    drep_id: z.string().nullish(),
    drep_hash: z.string().nullish(),
  }),
);
const poolsExtendedSchema = z.array(
  z.object({
    pool_id: z.string(),
    hex: z.string(),
    metadata: z.object({ ticker: z.string().nullish() }).nullish(),
  }),
);
/** Yaci Store `/pools/registrations`. */
const poolRegistrationsSchema = z.array(
  z.object({ pool_id: z.string(), pool_id_bech32: z.string().nullish() }),
);

/** Blockfrost's and Yaci's DRep spellings, as StakeSummary.drep (INTERFACES.md 4.1). */
export function drepOf(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const upper = raw.toUpperCase();
  if (upper === "DREP_ALWAYS_ABSTAIN" || upper === "ABSTAIN") return "abstain";
  if (upper === "DREP_ALWAYS_NO_CONFIDENCE" || upper === "NO_CONFIDENCE") return "no-confidence";
  return raw;
}

const toBlock = (b: z.infer<typeof blockSchema>): Block => ({
  height: b.height,
  hash: b.hash,
  slot: b.slot,
  time: b.time * 1000,
});

function toChainUtxo(u: z.infer<typeof utxoSchema>): ChainUtxo {
  const output: ChainUtxo["output"] = { address: u.address, amount: u.amount };
  if (u.data_hash) output.dataHash = u.data_hash;
  if (u.inline_datum) output.plutusData = u.inline_datum;
  if (u.reference_script_hash) output.scriptHash = u.reference_script_hash;
  return { input: { txHash: u.tx_hash, outputIndex: u.output_index }, output };
}

function ioToUtxo(txHash: string, o: z.infer<typeof txIoSchema>): ChainUtxo | null {
  if (o.address === undefined || o.amount === undefined) return null;
  return toChainUtxo({
    tx_hash: o.tx_hash ?? txHash,
    output_index: o.output_index,
    address: o.address,
    amount: o.amount,
    data_hash: o.data_hash,
    inline_datum: o.inline_datum,
    reference_script_hash: o.reference_script_hash,
  });
}

/** A `ChainReader` over the Blockfrost REST API (Yaci DevKit serves a compatible subset). */
export function createBlockfrostChain(options: BlockfrostOptions): ChainReader {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const pageSize = options.pageSize ?? 100;
  const scanDepth = options.spentScanDepth ?? 50;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const headers: Record<string, string> = {};
  if (options.projectId) headers.project_id = options.projectId;

  async function request(path: string, init?: RequestInit): Promise<Response> {
    return doFetch(`${base}${path}`, {
      ...init,
      headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function get<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S> | null> {
    const res = await request(path);
    if (res.status === 404) return null;
    if (!res.ok) throw new ChainError(res.status, `GET ${path}: ${await snippet(res)}`);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new ChainError(502, `GET ${path}: unexpected response shape`);
    return parsed.data;
  }

  async function must<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> {
    const value = await get(path, schema);
    if (value === null) throw new ChainError(404, `GET ${path}: not found`);
    return value;
  }

  async function pages<T>(path: string, schema: z.ZodType<T[]>): Promise<T[]> {
    const all: T[] = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 1; page <= MAX_PAGES; page++) {
      const items =
        (await get(`${path}${sep}count=${String(pageSize)}&page=${String(page)}`, schema)) ?? [];
      all.push(...items);
      if (items.length < pageSize) break;
    }
    return all;
  }

  async function txPoint(txHash: string): Promise<TxPoint> {
    const tx = await must(`/txs/${txHash}`, txSchema);
    const seconds =
      tx.block_time ?? (await must(`/blocks/${String(tx.block_height)}`, blockSchema)).time;
    return { txHash: tx.hash, slot: tx.slot, time: seconds * 1000 };
  }

  async function scanForSpender(
    ref: UtxoRef,
    scriptHash: string,
    address: string | undefined,
  ): Promise<TxPoint | null> {
    const where = options.byAddress && address ? address : scriptCredential(scriptHash);
    // Newest first, back to the transaction that created `ref`: nothing older can spend it, so a
    // null here means "not spent", never "too old to find" (IDX-3).
    for (let page = 1; page <= MAX_PAGES; page++) {
      const path = `/addresses/${where}/transactions?order=desc&count=${String(scanDepth)}&page=${String(page)}`;
      const txs = (await get(path, addressTxsSchema)) ?? [];
      for (const { tx_hash } of txs) {
        if (tx_hash === ref.txHash) return null;
        const utxos = await must(`/txs/${tx_hash}/utxos`, txUtxosSchema);
        const spends = utxos.inputs.some(
          (i) => i.tx_hash === ref.txHash && i.output_index === ref.outputIndex,
        );
        if (spends) return txPoint(tx_hash);
      }
      if (txs.length < scanDepth) break;
    }
    return null;
  }

  /** The stake credentials of a transaction's outputs at the script (YieldLoan loans). */
  async function stakesIn(txHash: string, scriptHash: string): Promise<Credential[]> {
    const utxos = await must(`/txs/${txHash}/utxos`, txUtxosSchema);
    return utxos.outputs.flatMap((o) => {
      const parsed = o.address === undefined ? null : parseAddress(o.address);
      return parsed?.payment?.hash === scriptHash && parsed.stake ? [parsed.stake] : [];
    });
  }

  async function voteChanges(rewardAddress: string): Promise<DelegationChange[]> {
    const rows = await pages(
      `/governance/delegation-votes/address/${rewardAddress}?order=asc`,
      voteDelegationsSchema,
    );
    return rows.flatMap((r): DelegationChange[] => {
      const target = drepOf(
        ["ABSTAIN", "NO_CONFIDENCE"].includes(r.drep_type)
          ? r.drep_type
          : (r.drep_id ?? r.drep_hash),
      );
      return target === null ? [] : [{ txHash: r.tx_hash, target }];
    });
  }

  return {
    async tip() {
      return toBlock(await must("/blocks/latest", blockSchema));
    },

    async blockAt(height) {
      const block = await get(`/blocks/${String(height)}`, blockSchema);
      return block === null ? null : toBlock(block);
    },

    async scriptUtxos(scriptHash, stakes) {
      // Blockfrost takes the script credential; Yaci Store only takes addresses, so there it is
      // the offers' enterprise address plus one base address per known lender stake.
      const addresses = options.byAddress
        ? [null, ...stakes].map((stake) => scriptAddress(scriptHash, stake))
        : [scriptCredential(scriptHash)];
      const utxos: z.infer<typeof utxoSchema>[] = [];
      for (const address of addresses) {
        utxos.push(...(await pages(`/addresses/${address}/utxos`, z.array(utxoSchema))));
      }
      return utxos.map(toChainUtxo);
    },

    txPoint,

    async txUtxos(txHash) {
      const utxos = await must(`/txs/${txHash}/utxos`, txUtxosSchema);
      const spent = utxos.inputs.filter((i) => i.collateral !== true && i.reference !== true);
      return {
        inputs: spent.flatMap((i) => ioToUtxo(txHash, i) ?? []),
        outputs: utxos.outputs.flatMap((o) => ioToUtxo(txHash, o) ?? []),
      };
    },

    async utxosWith(address, unit) {
      return (await pages(`/addresses/${address}/utxos/${unit}`, z.array(utxoSchema))).map(
        toChainUtxo,
      );
    },

    async holdersOf(unit) {
      // No page parameter: Yaci Store counts these pages from 0, Blockfrost from 1. An NFT has
      // one holder, so the first page is all there is.
      const rows = (await get(`/assets/${unit}/addresses?count=100`, holdersSchema)) ?? [];
      return rows.map((r) => ({ address: r.address, quantity: BigInt(r.quantity) }));
    },

    async stakeAccount(rewardAddress) {
      const account = await get(`/accounts/${rewardAddress}`, accountSchema);
      if (account === null) return null;
      const result: StakeAccount = {
        registered: account.active ?? null,
        pool: account.pool_id ?? null,
        drep: drepOf(account.drep_id),
        withdrawable: BigInt(account.withdrawable_amount),
      };
      // Yaci Store's account has no DRep: its vote delegation history has the latest one.
      if (account.drep_id === undefined) {
        result.drep = (await voteChanges(rewardAddress)).at(-1)?.target ?? null;
      }
      return result;
    },

    async accountWithdrawals(rewardAddress) {
      const rows = await pages(`/accounts/${rewardAddress}/withdrawals`, withdrawalsSchema);
      return rows.map((r) => ({ txHash: r.tx_hash, lovelace: BigInt(r.amount) }));
    },

    async accountPoolChanges(rewardAddress) {
      const rows = await pages(`/accounts/${rewardAddress}/delegations`, poolDelegationsSchema);
      return rows.map((r): DelegationChange => ({ txHash: r.tx_hash, target: r.pool_id }));
    },

    accountVoteChanges: voteChanges,

    async pools() {
      const extended = await get(`/pools/extended?count=100`, poolsExtendedSchema);
      if (extended !== null) {
        return extended.map((p): PoolInfo => ({
          id: p.pool_id,
          hex: p.hex,
          ticker: p.metadata?.ticker ?? null,
        }));
      }
      // Yaci Store has no extended pool list; its registrations carry both spellings.
      const regs = await pages("/pools/registrations", poolRegistrationsSchema);
      const seen = new Map<string, PoolInfo>();
      for (const r of regs) {
        if (r.pool_id_bech32)
          seen.set(r.pool_id, { id: r.pool_id_bech32, hex: r.pool_id, ticker: null });
      }
      return [...seen.values()];
    },

    async scriptStakes(scriptHash, after) {
      if (!options.byAddress) return { stakes: [], cursor: after };
      const offers = scriptAddress(scriptHash, null);
      const fresh: string[] = [];
      // Every accept spends an offer at the enterprise address, so its transaction is listed there.
      scan: for (let page = 1; page <= MAX_PAGES; page++) {
        const path = `/addresses/${offers}/transactions?order=desc&count=${String(pageSize)}&page=${String(page)}`;
        const txs = (await get(path, addressTxsSchema)) ?? [];
        for (const { tx_hash } of txs) {
          if (tx_hash === after) break scan;
          fresh.push(tx_hash);
        }
        if (txs.length < pageSize) break;
      }
      const stakes: Credential[] = [];
      for (const txHash of fresh) stakes.push(...(await stakesIn(txHash, scriptHash)));
      return { stakes, cursor: fresh[0] ?? after };
    },

    async spentBy(ref, scriptHash) {
      const utxos = await get(`/txs/${ref.txHash}/utxos`, txUtxosSchema);
      const out = utxos?.outputs.find((o) => o.output_index === ref.outputIndex);
      if (out?.consumed_by_tx) return txPoint(out.consumed_by_tx);
      // Providers without `consumed_by_tx` (Yaci) need the scan; null means "not spent yet".
      if (out?.consumed_by_tx === null) return null;
      return scanForSpender(ref, scriptHash, out?.address);
    },

    async epochStakes(epochs) {
      const pools = await pages("/pools", poolIdsSchema);
      const totals = new Map<number, EpochStake>();
      for (let i = 0; i < pools.length; i += POOL_CONCURRENCY) {
        const batch = pools.slice(i, i + POOL_CONCURRENCY);
        const histories = await Promise.all(
          batch.map((id) =>
            get(`/pools/${id}/history?order=desc&count=${String(epochs)}`, poolHistorySchema),
          ),
        );
        for (const entry of histories.flatMap((h) => h ?? [])) {
          const t = totals.get(entry.epoch) ?? { epoch: entry.epoch, rewards: 0n, activeStake: 0n };
          t.rewards += BigInt(entry.rewards);
          t.activeStake += BigInt(entry.active_stake);
          totals.set(entry.epoch, t);
        }
      }
      return [...totals.values()].sort((a, b) => a.epoch - b.epoch);
    },

    async accountRewards(stakeAddr) {
      const rows = await pages(`/accounts/${stakeAddr}/rewards?order=desc`, accountRewardsSchema);
      const perEpoch = new Map<number, bigint>();
      for (const r of rows) perEpoch.set(r.epoch, (perEpoch.get(r.epoch) ?? 0n) + BigInt(r.amount));
      return [...perEpoch]
        .map(([epoch, lovelace]): EpochReward => ({ epoch, lovelace }))
        .sort((a, b) => a.epoch - b.epoch);
    },

    async submitTx(cborHex) {
      const res = await request("/tx/submit", {
        method: "POST",
        headers: { "Content-Type": "application/cbor" },
        body: Buffer.from(cborHex, "hex"),
      });
      if (!res.ok) throw new ChainError(res.status, await snippet(res));
      // Blockfrost answers a JSON string; some Blockfrost-compatible servers answer bare text.
      const text = (await res.text()).trim();
      const txHash = z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .safeParse(text.startsWith('"') ? text.slice(1, -1) : text);
      if (!txHash.success) throw new ChainError(502, "submit: unexpected response shape");
      return txHash.data;
    },
  };
}

async function snippet(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  return `${String(res.status)} ${text.slice(0, ERROR_SNIPPET)}`;
}
