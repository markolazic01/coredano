// Test fixtures shaped like the REST API (INTERFACES.md section 4.1). Used by unit tests only.
import type { PositionView } from "./api.js";
import type { Deployment } from "./deployments.js";

export const ID = "ab".repeat(28);

export function positionView(over: Partial<PositionView> = {}): PositionView {
  return {
    id: ID,
    state: "offer",
    phase: "waiting",
    outcome: null,
    utxo: { txHash: "cd".repeat(32), outputIndex: 0 },
    terms: {
      principalAmount: "100000000",
      ratioBps: 30_000,
      termMs: 1_800_000,
      termDays: 30,
      end: { kind: "payBack" },
      rewardsTo: null,
      proceedsTo: null,
    },
    cycle: 0,
    expiresAt: 9e12,
    collateralLovelace: null,
    openedAt: null,
    due: null,
    repayFrom: null,
    claimFrom: null,
    renewal: null,
    holds: null,
    value: { lovelace: "3000000", principal: "100000000" },
    reserveLovelace: "3000000",
    units: {
      state: `${"11".repeat(28)}00${ID}`,
      lender: `${"11".repeat(28)}01${ID}`,
      borrower: null,
    },
    holders: { lender: "addr_test1lender", borrower: null },
    stake: {
      scriptHash: "ef".repeat(28),
      rewardAddress: "stake_test1x",
      registered: true,
      pool: "pool1x",
      drep: null,
      withdrawableLovelace: "0",
      earnedLovelace: "0",
      withdrawnLovelace: "0",
    },
    risk: { label: "safe", fallCoveredPct: 66.7 },
    actions: { lender: ["close", "setPayouts", "transfer"], borrower: [], anyone: ["take"] },
    ...over,
  };
}

export const h28 = (c: string) => c.repeat(56);
const ref = { txHash: "a".repeat(64), outputIndex: 0 };

export const sampleDeployment = (
  network: "devnet" | "preview" | "preprod" = "preprod",
): Deployment => ({
  version: 1,
  network,
  deployedAt: "2026-12-13T10:00:00Z",
  dayMs: network === "devnet" ? 60_000 : 86_400_000,
  loan: {
    scriptHash: h28("1"),
    policyId: h28("1"),
    address: "addr_test1wloan",
    referenceScript: ref,
  },
  stake: { template: { prefix: "03aa", middle: "bb", suffix: "" } },
  settings: {
    scriptHash: h28("2"),
    address: "addr_test1wsettings",
    policyId: h28("3"),
    tokenName: "",
  },
  price: {
    scriptHash: h28("4"),
    address: "addr_test1wprice",
    policyId: h28("5"),
    tokenName: "7072696365",
    applyDelayMs: 0,
  },
  admin: {
    scriptHash: h28("6"),
    rewardAddress: "stake_test1admin",
    members: [h28("7")],
    threshold: 1,
    referenceScript: ref,
  },
  principal: { policyId: h28("8"), assetName: "7455534443", ticker: "tUSDC", decimals: 6 },
  treasury: "addr_test1qtreasury",
  params: { minPrincipal: "1000000" },
});
