// An in-memory chain for builder tests: a fetcher over a fixed UTxO set, and a
// deployment whose reference script is the blueprint's yieldloan validator.
// These tests give the builders no evaluator, so they check the shape of each
// transaction; the devnet lifecycle test (test/lifecycle.test.ts) runs the rules.
import {
  applyParamsToScript,
  customNetwork,
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  resolveScriptHash,
  resolveScriptRef,
  type IFetcher,
  type UTxO,
} from "@meshsdk/core";

import blueprint from "../../../../blueprint/plutus.json" with { type: "json" };
import { PREPROD_HORIZON_MS } from "../chain.js";
import { bech32Address } from "../data.js";
import { encodeSettingsDatum, type ProtocolSettings } from "../datum.js";
import type { Deployment, YieldLoanContext } from "../types.js";
import { borrowerAddress, deployment, hash28, hash32, utxo } from "./fixtures.js";

const yieldloan = blueprint.validators.find((v) => v.title === "yieldloan.yieldloan.spend");
if (yieldloan === undefined) throw new Error("blueprint/plutus.json lacks yieldloan");

const settingsPolicy = hash28("5e");
const settingsName = "";
const code = applyParamsToScript(yieldloan.compiledCode, [settingsPolicy, settingsName]);
const scriptHash = resolveScriptHash(code, "V3");

/** Midnight UTC, 1 Dec 2026; one-second slots. */
export const SYSTEM_START = Date.UTC(2026, 11, 1);
export const network = customNetwork({
  name: "devnet",
  systemStart: SYSTEM_START,
  slotLengthMs: 1000,
  epochLength: 600,
});

export const settings: ProtocolSettings = {
  version: 1,
  principal: { policyId: deployment.principal.policyId, assetName: deployment.principal.assetName },
  minPrincipal: 1_000_000n,
  minDurationMs: 60_000,
  maxDurationMs: 31_536_000_000,
  feeFixedPpm: 0,
  feePerYearPpm: 0,
  repayWindowMs: 60_000,
  graceMs: 60_000,
  maxValidityMs: 600_000,
  treasuryAddress: bech32Address({ type: "key", hash: hash28("7e") }, null),
  paused: false,
};

export const testDeployment: Deployment = {
  ...deployment,
  yieldloan: {
    scriptHash,
    address: bech32Address({ type: "script", hash: scriptHash }, null),
    referenceScript: { txHash: hash32("e1"), outputIndex: 0 },
  },
  settings: {
    policyId: settingsPolicy,
    tokenName: settingsName,
    utxo: { txHash: hash32("e2"), outputIndex: 0 },
  },
};

function referenceScriptUtxo(): UTxO {
  const base = utxo(testDeployment.yieldloan.referenceScript, borrowerAddress, {
    lovelace: 20_000_000n,
  });
  return {
    ...base,
    output: { ...base.output, scriptRef: resolveScriptRef({ code, version: "V3" }), scriptHash },
  };
}

export function settingsUtxo(
  value: ProtocolSettings = settings,
  nft = 1n,
  ref = testDeployment.settings.utxo,
): UTxO {
  return utxo(
    ref,
    bech32Address({ type: "script", hash: settingsPolicy }, null),
    { lovelace: 5_000_000n, [settingsPolicy + settingsName]: nft },
    encodeSettingsDatum(value),
  );
}

const unsupported = (): never => {
  throw new Error("not used by the builders");
};

const holds = (u: UTxO, unit: string): boolean => u.output.amount.some((a) => a.unit === unit);

/**
 * A fetcher over the unspent `utxos`, plus the reference script and, unless one
 * of them holds the Settings NFT, the Settings UTxO. Like Blockfrost and Yaci,
 * `fetchUTxOs` by transaction also returns the `spent` outputs; the address
 * query returns only unspent ones.
 */
export function fakeFetcher(utxos: UTxO[], spent: UTxO[] = []): IFetcher {
  const live = [referenceScriptUtxo(), ...utxos];
  if (!utxos.some((u) => holds(u, settingsPolicy + settingsName))) live.push(settingsUtxo());
  const recorded = [...live, ...spent];
  return {
    fetchUTxOs: (hash: string, index?: number) =>
      Promise.resolve(
        recorded.filter(
          (u) => u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
        ),
      ),
    fetchAddressUTxOs: (address: string, asset?: string) =>
      Promise.resolve(
        live.filter(
          (u) => u.output.address === address && (asset === undefined || holds(u, asset)),
        ),
      ),
    fetchProtocolParameters: () => Promise.resolve(DEFAULT_PROTOCOL_PARAMETERS),
    fetchCostModels: () =>
      Promise.resolve([
        DEFAULT_V1_COST_MODEL_LIST,
        DEFAULT_V2_COST_MODEL_LIST,
        DEFAULT_V3_COST_MODEL_LIST,
      ]),
    fetchAccountInfo: unsupported,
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

export function context(utxos: UTxO[], spent: UTxO[] = []): YieldLoanContext {
  return {
    deployment: testDeployment,
    fetcher: fakeFetcher(utxos, spent),
    network: "devnet",
    networkConfig: network,
    horizonMs: PREPROD_HORIZON_MS,
  };
}
