// An in-memory chain for builder tests: a fetcher over a mutable UTxO set and
// stake accounts, a clock, and `apply` to play a built transaction onto it
// (spend its inputs, add its outputs, register / delegate / withdraw). Builders
// run with `evaluator: null`, so they check shapes and guards; the scripts are
// judged by the devnet tests (test/v1/).
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  resolveScriptHash,
  resolveScriptRef,
  toMeshUtxo,
  type AccountInfo,
  type IFetcher,
  type UTxO,
} from "@meshsdk/core";

import { encodePriceRecord, encodeProtocolSettings, encodeSettingsDatum } from "../codec.js";
import type { PlutusJson } from "../data.js";
import { rewardAddressOf } from "../scripts.js";
import type { BuiltTx, WalletInput } from "../tx/common.js";
import type { Ctx, PriceRecord, ProtocolSettings } from "../types.js";
import {
  adminCode,
  deployment,
  HORIZON_MS,
  loanCode,
  network,
  priceCode,
  settingsCode,
  priceNft,
  settingsNft,
  utxo,
} from "./fixtures.js";

export interface Account {
  registered: boolean;
  rewards: bigint;
  pool: string | null;
  drep: string | null;
}

const key = (u: { txHash: string; outputIndex: number }) => `${u.txHash}#${String(u.outputIndex)}`;
const holds = (u: UTxO, unit: string): boolean => u.output.amount.some((a) => a.unit === unit);

const unsupported = (): never => {
  throw new Error("not used by the builders");
};

function scriptUtxo(ref: { txHash: string; outputIndex: number }, code: string): UTxO {
  const base = utxo(ref, deployment.treasury, {
    lovelace: 30_000_000n,
  });
  return {
    ...base,
    output: {
      ...base.output,
      scriptRef: resolveScriptRef({ code, version: "V3" }),
      scriptHash: resolveScriptHash(code, "V3"),
    },
  };
}

export class FakeChain {
  readonly live = new Map<string, UTxO>();
  readonly spent = new Map<string, UTxO>();
  readonly accounts = new Map<string, Account>();
  now: number;
  /** Every transaction applied, in order. */
  readonly history: BuiltTx[] = [];
  private nextTx = 0;

  constructor(now: number, settings: ProtocolSettings, price: PriceRecord) {
    this.now = now;
    this.add(scriptUtxo(deployment.loan.referenceScript, loanCode));
    if (deployment.price.referenceScript !== undefined) {
      this.add(scriptUtxo(deployment.price.referenceScript, priceCode));
    }
    this.add(scriptUtxo(deployment.admin.referenceScript, adminCode));
    if (deployment.settings.referenceScript !== undefined) {
      this.add(scriptUtxo(deployment.settings.referenceScript, settingsCode));
    }
    this.setSettings(settings);
    this.setPrice(price);
  }

  add(u: UTxO): UTxO {
    this.live.set(key(u.input), u);
    return u;
  }

  /** A fresh transaction hash for UTxOs the test makes up. */
  freshRef(): { txHash: string; outputIndex: number } {
    this.nextTx += 1;
    return { txHash: this.nextTx.toString(16).padStart(64, "f"), outputIndex: 0 };
  }

  fund(address: string, amount: Record<string, bigint>): UTxO {
    return this.add(utxo(this.freshRef(), address, amount));
  }

  private replaceNft(address: string, unit: string, datum: PlutusJson): void {
    for (const [k, u] of this.live) if (holds(u, unit)) this.live.delete(k);
    this.add(utxo(this.freshRef(), address, { lovelace: 5_000_000n, [unit]: 1n }, datum));
  }

  setSettings(
    settings: ProtocolSettings,
    next: ProtocolSettings | null = null,
    nextApply: number | null = null,
  ): void {
    this.replaceNft(
      deployment.settings.address,
      settingsNft.policyId + settingsNft.assetName,
      encodeSettingsDatum(
        encodeProtocolSettings(settings),
        next === null ? null : encodeProtocolSettings(next),
        nextApply,
      ),
    );
  }

  setPrice(price: PriceRecord, next: PriceRecord | null = null, nextApply: number | null = null) {
    this.replaceNft(
      deployment.price.address,
      priceNft.policyId + priceNft.assetName,
      encodeSettingsDatum(
        encodePriceRecord(price),
        next === null ? null : encodePriceRecord(next),
        nextApply,
      ),
    );
  }

  /** A raw UTxO at the price address with a given datum (fake or malformed records). */
  setPriceUtxo(u: UTxO): void {
    for (const [k, v] of this.live)
      if (holds(v, priceNft.policyId + priceNft.assetName)) this.live.delete(k);
    this.add(u);
  }

  utxosAt(address: string): UTxO[] {
    return [...this.live.values()].filter((u) => u.output.address === address);
  }

  account(rewardAddress: string): Account {
    let found = this.accounts.get(rewardAddress);
    if (found === undefined) {
      found = { registered: false, rewards: 0n, pool: null, drep: null };
      this.accounts.set(rewardAddress, found);
    }
    return found;
  }

  /**
   * A wallet: every live UTxO at `address`; its collateral is the first pure-ADA UTxO of 5 to 20
   * ADA (one of 10 ADA is created when there is none).
   */
  wallet(address: string): WalletInput {
    const mine = this.utxosAt(address);
    let coll = mine.find(
      (u) =>
        u.output.amount.length === 1 &&
        u.output.amount[0]?.unit === "lovelace" &&
        BigInt(u.output.amount[0].quantity) >= 5_000_000n &&
        BigInt(u.output.amount[0].quantity) <= 20_000_000n,
    );
    coll ??= this.fund(address, { lovelace: 10_000_000n });
    return { walletAddress: address, walletUtxos: this.utxosAt(address), collateralUtxo: coll };
  }

  fetcher(): IFetcher {
    return {
      fetchUTxOs: (hash: string, index?: number) =>
        Promise.resolve(
          [...this.live.values(), ...this.spent.values()].filter(
            (u) =>
              u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
          ),
        ),
      fetchAddressUTxOs: (address: string, asset?: string) =>
        Promise.resolve(
          this.utxosAt(address).filter((u) => asset === undefined || holds(u, asset)),
        ),
      fetchProtocolParameters: () => Promise.resolve(DEFAULT_PROTOCOL_PARAMETERS),
      fetchCostModels: () =>
        Promise.resolve([
          DEFAULT_V1_COST_MODEL_LIST,
          DEFAULT_V2_COST_MODEL_LIST,
          DEFAULT_V3_COST_MODEL_LIST,
        ]),
      fetchAccountInfo: (rewardAddress: string): Promise<AccountInfo> => {
        const a = this.accounts.get(rewardAddress);
        if (!a?.registered) return Promise.reject(new Error("404 not found"));
        return Promise.resolve({
          active: true,
          balance: "0",
          rewards: a.rewards.toString(),
          withdrawals: "0",
          ...(a.pool === null ? {} : { poolId: a.pool }),
          drep: a.drep,
        });
      },
      fetchAddressTxs: unsupported,
      fetchAssetAddresses: unsupported,
      fetchAssetMetadata: unsupported,
      fetchBlockInfo: unsupported,
      fetchCollectionAssets: unsupported,
      fetchTxInfo: unsupported,
      fetchGovernanceProposal: unsupported,
      get: unsupported,
    };
  }

  ctx(): Ctx {
    return {
      deployment,
      fetcher: this.fetcher(),
      evaluator: null,
      network: "devnet",
      networkConfig: network,
      horizonMs: HORIZON_MS,
      now: () => this.now,
    };
  }

  /** Play a built transaction onto the chain, as the ledger would if the scripts pass. */
  apply(tx: BuiltTx): void {
    const { built } = tx;
    for (const input of built.inputs) {
      const k = key(input);
      const found = this.live.get(k);
      if (found === undefined) throw new Error(`input ${k} is not live`);
      this.live.delete(k);
      this.spent.set(k, found);
    }
    for (const out of built.outputs) this.add(toMeshUtxo(out));
    for (const [address, amount] of Object.entries(built.prototype.body.withdrawals ?? {})) {
      const a = this.account(address);
      if (BigInt(amount) !== a.rewards)
        throw new Error(`withdrawal of ${amount} is not the balance`);
      a.rewards = 0n;
    }
    for (const cert of built.prototype.body.certs ?? []) this.certify(cert);
    this.history.push(tx);
  }

  private certify(cert: unknown): void {
    const { type, value } = cert as {
      type: string;
      value: {
        stake_credential?: { type: string; value: string };
        pool_keyhash?: string;
        drep?: unknown;
      };
    };
    const hash = value.stake_credential?.value;
    if (hash === undefined) return;
    const a = this.account(rewardOf(hash));
    if (type.includes("DEREGISTRATION")) {
      if (a.rewards !== 0n) throw new Error("deregistering an account with rewards");
      a.registered = false;
      a.pool = null;
      a.drep = null;
      return;
    }
    if (type.includes("REGISTRATION")) a.registered = true;
    if (value.pool_keyhash !== undefined) a.pool = value.pool_keyhash;
    if (value.drep !== undefined) a.drep = JSON.stringify(value.drep);
  }

  /** The live UTxO with `unit`, if any. */
  holder(unit: string): UTxO | undefined {
    return [...this.live.values()].find((u) => holds(u, unit));
  }
}

const rewardOf = rewardAddressOf;
