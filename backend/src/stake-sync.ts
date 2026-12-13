// Stake accounts of positions (spec 4.2), read by a job; the API answers from SQLite.
import { DataError, asBytes, decodePlutusData } from "./cardano/plutus-data.js";
import type { ChainReader, TxPoint, TxUtxos } from "./chain/types.js";
import type { Deployment } from "./deployment.js";
import type { JobOutcome } from "./jobs.js";
import type { PositionRow, Store } from "./store.js";

/** Treasury share of a withdrawal: treasury outputs tagged `B stake_hash` (INTERFACES.md 1.3, NP-13). */
export function treasuryShareIn(tx: TxUtxos, treasury: string, stakeHash: string): bigint {
  let total = 0n;
  for (const out of tx.outputs) {
    if (out.output.address !== treasury || out.output.plutusData === undefined) continue;
    let tag: string;
    try {
      tag = asBytes(decodePlutusData(out.output.plutusData));
    } catch (err) {
      if (err instanceof DataError) continue;
      throw err;
    }
    if (tag !== stakeHash) continue;
    const lovelace = out.output.amount.find((a) => a.unit === "lovelace");
    total += BigInt(lovelace?.quantity ?? "0");
  }
  return total;
}

export interface StakeSyncDeps {
  chain: ChainReader;
  store: Store;
  deployment: () => Deployment | null;
  now: () => number;
}

/** JOB-1: refreshes open positions, and a closed one once more for its final withdrawal. */
export class StakeSync {
  constructor(private readonly deps: StakeSyncDeps) {}

  async refreshAll(): Promise<JobOutcome> {
    const { store } = this.deps;
    const rows = store.openPositions();
    const ids = new Set(rows.map((r) => r.id));
    return this.refresh([...ids]);
  }

  async refresh(ids: string[]): Promise<JobOutcome> {
    const deployment = this.deps.deployment();
    if (deployment === null) return "empty";
    const failed: string[] = [];
    for (const id of ids) {
      const row = this.deps.store.getPosition(id);
      if (row === null) continue;
      try {
        await this.refreshOne(row, deployment);
      } catch (err) {
        failed.push(`${id}: ${(err as Error).message}`);
      }
    }
    if (failed.length > 0) throw new Error(`stake refresh failed for ${failed.join("; ")}`);
    return "ok";
  }

  private async refreshOne(row: PositionRow, deployment: Deployment): Promise<void> {
    const { chain, store } = this.deps;
    const { scriptHash, rewardAddress } = row.position.stake;
    const account = await chain.stakeAccount(rewardAddress);
    const rewards = await chain.accountRewards(rewardAddress);
    const withdrawals = await chain.accountWithdrawals(rewardAddress);
    const known = new Set(store.withdrawals(scriptHash).map((w) => w.txHash));
    const fresh: { txHash: string; lovelace: bigint; at: TxPoint; treasury: bigint }[] = [];
    for (const w of withdrawals) {
      // A zero withdrawal (Close of an empty account, seen on Yaci) moves nothing: not an event.
      if (known.has(w.txHash) || w.lovelace === 0n) continue;
      const at = await chain.txPoint(w.txHash);
      const tx = await chain.txUtxos(w.txHash);
      fresh.push({ ...w, at, treasury: treasuryShareIn(tx, deployment.treasury, scriptHash) });
    }
    const pools = await chain.accountPoolChanges(rewardAddress);
    const votes = await chain.accountVoteChanges(rewardAddress);
    const delegations: { type: "pool" | "vote"; target: string; at: TxPoint }[] = [];
    for (const [type, changes] of [
      ["pool", pools],
      ["vote", votes],
    ] as const) {
      for (const c of changes) {
        if (store.hasEventTx(row.id, c.txHash)) continue;
        delegations.push({ type, target: c.target, at: await chain.txPoint(c.txHash) });
      }
    }

    store.transaction(() => {
      store.putStakeAccount({
        positionId: row.id,
        stakeHash: scriptHash,
        rewardAddress,
        // SM-C05, SM-X03: when the provider can't say, registration follows the position's existence.
        registered: account?.registered ?? row.state !== "closed",
        pool: account?.pool ?? null,
        drep: account?.drep ?? null,
        withdrawable: account?.withdrawable ?? 0n,
        updatedAt: this.deps.now(),
      });
      store.putStakeRewards(scriptHash, rewards);
      for (const w of fresh) {
        store.addWithdrawal(scriptHash, {
          txHash: w.txHash,
          slot: w.at.slot,
          time: w.at.time,
          lovelace: w.lovelace,
          treasuryLovelace: w.treasury,
        });
        store.addEvent(row.id, "withdrawn", w.at, row.position.datum.cycle, {
          lovelace: w.lovelace.toString(),
          treasuryLovelace: w.treasury.toString(),
        });
      }
      for (const d of delegations) {
        store.addEvent(row.id, d.type, d.at, row.position.datum.cycle, {
          [d.type === "pool" ? "pool" : "drep"]: d.target,
        });
      }
    });
  }
}
