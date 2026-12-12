// Test fixtures: a deployment derived from the root blueprint (the stub until
// the on-chain streams land; swap the blueprint and every test still builds,
// since unit tests never evaluate scripts), deterministic keys and addresses,
// Settings and price values from INTERFACES.md section 6 (devnet column).
import { customNetwork, serializeData, type UTxO } from "@meshsdk/core";

import blueprintJson from "../../../../blueprint/plutus.json" with { type: "json" };
import { bech32Address } from "../data.js";
import {
  adminParams,
  applyParams,
  compiledCode,
  loanParams,
  settingsLikeParams,
  stakeTemplateOf,
  TITLES,
  rewardAddressOf,
} from "../scripts.js";
import type {
  AssetId,
  Blueprint,
  Credential,
  Deployment,
  LoanTerms,
  PriceRecord,
  ProtocolSettings,
} from "../types.js";

export const blueprint: Blueprint = blueprintJson;

export const hash28 = (byte: string): string => byte.repeat(28);
export const hash32 = (byte: string): string => byte.repeat(32);
export const toHex = (text: string): string =>
  Array.from(new TextEncoder().encode(text), (x) => x.toString(16).padStart(2, "0")).join("");

/** Midnight UTC, 1 Dec 2026; one-second slots, 60-slot epochs (the devnet's shape). */
export const SYSTEM_START = Date.UTC(2026, 11, 1);
export const network = customNetwork({
  name: "devnet",
  systemStart: SYSTEM_START,
  slotLengthMs: 1000,
  epochLength: 60,
});
/** A wide horizon, so ranges are bounded by the rules, not by the node. */
export const HORIZON_MS = 129_600_000;

export const keys = {
  lender: hash28("a1"),
  borrower: hash28("b1"),
  keeper: hash28("c1"),
  other: hash28("d1"),
  treasury: hash28("7e"),
  admin: hash28("ad"),
};
const keyAddress = (hash: string, stake: Credential | null = null) =>
  bech32Address({ type: "key", hash }, stake);
export const addresses = {
  lender: keyAddress(keys.lender, { type: "key", hash: hash28("a2") }),
  borrower: keyAddress(keys.borrower),
  keeper: keyAddress(keys.keeper),
  other: keyAddress(keys.other),
  treasury: keyAddress(keys.treasury),
  admin: keyAddress(keys.admin),
};

export const principal: AssetId = { policyId: hash28("d0"), assetName: toHex("tUSDC") };
export const principalUnit = principal.policyId + principal.assetName;
const admin = applyParams(compiledCode(blueprint, TITLES.admin), adminParams([keys.admin], 1));
export const adminCode = admin.cbor;
const SETTINGS_NAME = toHex("YieldLoanSettings");
const settingsInstance = applyParams(
  compiledCode(blueprint, TITLES.settings),
  settingsLikeParams({ txHash: hash32("ef"), outputIndex: 0 }, admin.hash, SETTINGS_NAME, 0),
);
/** The real Settings instance (IR-3 builders spend it), published at `e2#0`. */
export const settingsCode = settingsInstance.cbor;
export const settingsNft: AssetId = {
  policyId: settingsInstance.hash,
  assetName: SETTINGS_NAME,
};
export const POOL = "pool1pu5jlj4q9w9jlxeu370a3c9myx47md5j5m2str0naunn2q3lkdy";

const template = stakeTemplateOf(blueprint, settingsNft, 2);
const loan = applyParams(compiledCode(blueprint, TITLES.loan), loanParams(settingsNft, template));
export const loanCode = loan.cbor;
const PRICE_NAME = toHex("YieldLoanPrice");
const price = applyParams(
  compiledCode(blueprint, TITLES.price),
  settingsLikeParams({ txHash: hash32("ee"), outputIndex: 0 }, admin.hash, PRICE_NAME, 0),
);
export const priceCode = price.cbor;
export const priceNft: AssetId = { policyId: price.hash, assetName: PRICE_NAME };

export const deployment: Deployment = {
  version: 1,
  network: "devnet",
  deployedAt: "2026-12-12T18:00:00Z",
  dayMs: 60_000,
  loan: {
    scriptHash: loan.hash,
    policyId: loan.hash,
    address: bech32Address({ type: "script", hash: loan.hash }, null),
    referenceScript: { txHash: hash32("e1"), outputIndex: 0 },
  },
  stake: { template },
  settings: {
    scriptHash: settingsNft.policyId,
    address: bech32Address({ type: "script", hash: settingsNft.policyId }, null),
    policyId: settingsNft.policyId,
    tokenName: settingsNft.assetName,
    referenceScript: { txHash: hash32("e2"), outputIndex: 0 },
    applyDelayMs: 0,
  },
  price: {
    scriptHash: priceNft.policyId,
    address: bech32Address({ type: "script", hash: priceNft.policyId }, null),
    policyId: priceNft.policyId,
    tokenName: priceNft.assetName,
    applyDelayMs: 0,
    referenceScript: { txHash: hash32("e3"), outputIndex: 0 },
  },
  admin: {
    scriptHash: admin.hash,
    rewardAddress: rewardAddressOf(admin.hash),
    members: [keys.admin],
    threshold: 1,
    referenceScript: { txHash: hash32("e4"), outputIndex: 0 },
  },
  principal: { ...principal, ticker: "tUSDC", decimals: 6 },
  treasury: addresses.treasury,
  params: {
    minPrincipal: "1000000",
    minDurationMs: 120_000,
    maxDurationMs: 21_900_000,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    maxValidityMs: 600_000,
    minRatioBps: 25_000,
    maxRatioBps: 50_000,
    maxPriceAgeMs: 900_000,
    minPrice: { num: "10000", den: "1" },
    maxPrice: { num: "100000000", den: "1" },
    noticeMs: 120_000,
    treasuryShareBps: 1000,
  },
};
/** The devnet Settings of INTERFACES.md section 6. */
export const settings: ProtocolSettings = {
  version: 1,
  principal,
  minPrincipal: 1_000_000n,
  minDurationMs: 120_000,
  maxDurationMs: 21_900_000,
  feeFixedPpm: 0,
  feePerYearPpm: 0,
  repayWindowMs: 60_000,
  graceMs: 60_000,
  maxValidityMs: 600_000,
  treasuryAddress: addresses.treasury,
  paused: false,
  minRatioBps: 25_000,
  maxRatioBps: 50_000,
  priceNft,
  maxPriceAgeMs: 900_000,
  minPrice: { num: 10_000n, den: 1n },
  maxPrice: { num: 100_000_000n, den: 1n },
  noticeMs: 120_000,
  treasuryShareBps: 1000,
};

/** 1 ADA = 0.50 tUSDC. */
export const priceAt = (asOf: number, num = 500_000n): PriceRecord => ({ num, den: 1n, asOf });

export const terms: LoanTerms = {
  principal,
  principalAmount: 100_000_000n,
  ratioBps: 30_000,
  minCollateralLovelace: 10_000_000n,
  termMs: 300_000,
  end: { kind: "payBack" },
  rewardsTo: null,
  proceedsTo: null,
};

export function utxo(
  ref: { txHash: string; outputIndex: number },
  address: string,
  amount: Record<string, bigint>,
  datum?: Parameters<typeof serializeData>[0],
): UTxO {
  return {
    input: { ...ref },
    output: {
      address,
      amount: Object.entries(amount).map(([unit, quantity]) => ({
        unit,
        quantity: quantity.toString(),
      })),
      ...(datum === undefined ? {} : { plutusData: serializeData(datum, "JSON") }),
    },
  };
}
