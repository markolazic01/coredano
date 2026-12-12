// Shared test fixtures: deterministic hashes, addresses, terms and a deployment.
import { serializeData, type Data, type UTxO } from "@meshsdk/core";

import { bech32Address } from "../data.js";
import type { Credential, Deployment, LoanTerms } from "../types.js";

export const hash28 = (byte: string): string => byte.repeat(28);
export const hash32 = (byte: string): string => byte.repeat(32);

export const lenderKey: Credential = { type: "key", hash: hash28("a1") };
export const lenderStakeKey: Credential = { type: "key", hash: hash28("a2") };
export const borrowerKey: Credential = { type: "key", hash: hash28("b1") };
export const routerScript: Credential = { type: "script", hash: hash28("c1") };

export const lenderAddress = bech32Address(lenderKey, lenderStakeKey);
export const borrowerAddress = bech32Address(borrowerKey, null);

export const scriptHash = hash28("5c");
export const principalPolicy = hash28("d0");
export const principalName = "7455534443"; // "tUSDC"
export const principalUnit = principalPolicy + principalName;

export const deployment: Deployment = {
  network: "devnet",
  deployedAt: "2026-12-11T18:00:00Z",
  yieldloan: {
    scriptHash,
    address: bech32Address({ type: "script", hash: scriptHash }, null),
    referenceScript: { txHash: hash32("e1"), outputIndex: 0 },
  },
  settings: {
    policyId: hash28("5e"),
    tokenName: "",
    utxo: { txHash: hash32("e2"), outputIndex: 0 },
  },
  principal: { policyId: principalPolicy, assetName: principalName, ticker: "tUSDC", decimals: 6 },
  params: {
    minDurationMs: 60_000,
    maxDurationMs: 31_536_000_000,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    minPrincipal: 1_000_000,
  },
};

export const terms: LoanTerms = {
  lenderAddress,
  lenderStake: lenderStakeKey,
  principal: { policyId: principalPolicy, assetName: principalName },
  principalAmount: 100_000_000n,
  repayAmount: 101_000_000n,
  collateralLovelace: 500_000_000n,
  durationMs: 30 * 24 * 3_600_000,
};

export function utxo(
  ref: { txHash: string; outputIndex: number },
  address: string,
  amount: Record<string, bigint>,
  datum?: Data,
): UTxO {
  return {
    input: ref,
    output: {
      address,
      amount: Object.entries(amount).map(([unit, quantity]) => ({
        unit,
        quantity: quantity.toString(),
      })),
      ...(datum === undefined ? {} : { plutusData: serializeData(datum) }),
    },
  };
}
