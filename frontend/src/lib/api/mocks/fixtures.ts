// Wire-format fixtures (JSON as the backend sends it, docs/v1/INTERFACES.md
// section 4). Deterministic, so tests and `just dev-mock` show the same data.
// One position per state of spec 4.1 (and per side), so every screen state
// renders from the mocks: the Mock wallet holds tokens on both sides.
import riskJson from "../../../../../docs/v1/backtest/risk.json";
import { collateralFor, estYieldPct, riskFor } from "../../loan";
import {
  anyoneActions,
  borrowerActions,
  enabledIds,
  lenderActions,
  phaseAt,
} from "../../position";
import type { EndOfTerm, PositionView, RiskRow } from "../schemas";
import { FIXTURE_KEYS, fixtureId, hex, type FixtureKey } from "./ids";

export { FIXTURE_KEYS, fixtureId };

export const DAY = 86_400_000;
/** The moment the fixtures describe; `dev-mock` runs its clock from here. */
export const MOCK_NOW = Date.parse("2026-12-11T12:00:00Z");
const NOW = MOCK_NOW;

/** A bech32-shaped test address (charset only, so the app's address check accepts it). */
const addr = (tag: string) =>
  `addr_test1qz${tag}${"q".repeat(96 - tag.length)}`;
export const MOCK_ADDRESS = addr("mywallet");
export const MOCK_LENDER = addr("lender");
export const MOCK_BORROWER = addr("taker");
export const MOCK_PAYOUT = addr("payee");
export const MOCK_LOAN_ADDRESS = `addr_test1wz${"l".repeat(51)}`;
export const MOCK_DREP = `drep1${"y".repeat(53)}`;
const LOAN_POLICY = hex(1, 28);
const POLICY = hex(7, 28);
const TICKER_HEX = "7455534443";

/** 1 ADA = 0.62 tUSDC: num / den smallest units. */
export const MOCK_PRICE = { num: 620_000n, den: 1n };
export const MOCK_ADA_USD = 0.62;
const PRINCIPAL = {
  policyId: POLICY,
  assetName: TICKER_HEX,
  ticker: "tUSDC",
  decimals: 6,
};

/** docs/v1/backtest/risk.json, camelCased: never typed by hand (INTERFACES.md 5). */
export const riskTable: RiskRow[] = riskJson.rows.map((r) => ({
  ratioBps: r.ratio_bps,
  termDays: r.term_days,
  label: r.label as RiskRow["label"],
  defaultPct: r.default_pct,
  lossPa: r.loss_pa,
  fallCoveredPct: r.fall_covered_pct,
  worstFallPct: r.worst_fall_pct,
}));

const CLOCK = {
  repayWindowMs: 7 * DAY,
  graceMs: 3 * DAY,
  noticeMs: 14 * DAY,
};

export const settingsFixture = {
  version: 1,
  principal: { policyId: POLICY, assetName: TICKER_HEX },
  minPrincipal: "1000000",
  minDurationMs: 14 * DAY,
  maxDurationMs: 365 * DAY,
  feeFixedPpm: 0,
  feePerYearPpm: 0,
  repayWindowMs: CLOCK.repayWindowMs,
  graceMs: CLOCK.graceMs,
  maxValidityMs: 3_600_000,
  treasuryAddress: `addr_test1vz${"t".repeat(51)}`,
  paused: false,
  minRatioBps: 25_000,
  maxRatioBps: 50_000,
  priceNft: { policyId: hex(5, 28), assetName: "" },
  maxPriceAgeMs: 3_600_000,
  minPrice: { num: "10000", den: "1" },
  maxPrice: { num: "100000000", den: "1" },
  noticeMs: CLOCK.noticeMs,
  treasuryShareBps: 1000,
};

export const configFixture = {
  network: "preprod",
  dayMs: DAY,
  deployment: {
    version: 1,
    network: "preprod",
    deployedAt: new Date(NOW - 30 * DAY).toISOString(),
    dayMs: DAY,
    loan: {
      scriptHash: LOAN_POLICY,
      policyId: LOAN_POLICY,
      address: MOCK_LOAN_ADDRESS,
      referenceScript: { txHash: hex(2, 32), outputIndex: 0 },
    },
    stake: { template: { prefix: "03", middle: "", suffix: "" } },
    settings: {
      scriptHash: hex(3, 28),
      address: "addr_test1wzsettings",
      policyId: hex(3, 28),
      tokenName: "",
    },
    price: {
      scriptHash: hex(5, 28),
      address: "addr_test1wzprice",
      policyId: hex(5, 28),
      tokenName: "",
      applyDelayMs: 0,
    },
    principal: PRINCIPAL,
    treasury: settingsFixture.treasuryAddress,
  },
  settings: settingsFixture,
  presets: { termDays: [30, 90, 180], ratioBps: [25_000, 30_000, 40_000] },
  risk: riskTable,
  stakingRateEstimatePct: 2.1,
  epochLengthMs: 5 * DAY,
  explorerUrl: null,
};

export const priceFixture = {
  num: MOCK_PRICE.num.toString(),
  den: MOCK_PRICE.den.toString(),
  asOf: NOW - 120_000,
  adaPrice: MOCK_ADA_USD,
  ageMs: 120_000,
  fresh: true,
  maxAgeMs: settingsFixture.maxPriceAgeMs,
  pending: null,
  source: "protocol",
};

export const poolsFixture = {
  pools: [
    {
      id: "pool1yieldloandemo0000000000000000000000000000000000",
      hex: hex(40, 28),
      ticker: "LEAF",
    },
    {
      id: "pool1seedstake000000000000000000000000000000000000000",
      hex: hex(41, 28),
      ticker: "SEED",
    },
    {
      id: "pool1nameless0000000000000000000000000000000000000000",
      hex: hex(42, 28),
      ticker: null,
    },
  ],
};

/** What a fixture position is, before it is turned into wire JSON. */
export interface Seed {
  /** a readable key for tests: `fixtureId("lender-claimable")` */
  key: FixtureKey | "new";
  state: PositionView["state"];
  amount: number;
  ratioBps: number;
  termDays: number;
  end: EndOfTerm;
  cycle?: number;
  expiresAt?: number;
  openedAt?: number;
  /** Renewable: notice was given, so `due` is set */
  noticed?: number;
  holds?: PositionView["holds"];
  outcome?: PositionView["outcome"];
  lender: string | null;
  borrower: string | null;
  /** the borrower token the holder has is of an earlier cycle (a default) */
  orphan?: boolean;
  rewardsTo?: string;
  proceedsTo?: string;
  earnedAda?: number;
  withdrawableAda?: number;
  drep?: string | null;
  updatedAt?: number;
}

const ADA = 1_000_000n;
const RESERVE = 2n * ADA;
const units = (n: number) => BigInt(n) * 1_000_000n;

export const SEEDS: Seed[] = [
  // The offer book (other lenders).
  {
    key: "book-safe",
    state: "offer",
    amount: 500,
    ratioBps: 30_000,
    termDays: 90,
    end: { kind: "payBack" },
    lender: MOCK_LENDER,
    borrower: null,
    expiresAt: NOW + 20 * DAY,
  },
  {
    key: "book-renewable",
    state: "offer",
    amount: 1_000,
    ratioBps: 25_000,
    termDays: 180,
    end: { kind: "renewable" },
    lender: MOCK_LENDER,
    borrower: null,
    expiresAt: NOW + 25 * DAY,
  },
  {
    key: "book-keep",
    state: "offer",
    amount: 2_000,
    ratioBps: 40_000,
    termDays: 30,
    end: { kind: "keepLending", until: NOW + 120 * DAY },
    lender: MOCK_LENDER,
    borrower: null,
    expiresAt: NOW + 120 * DAY,
  },
  {
    key: "book-small",
    state: "offer",
    amount: 250,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    lender: MOCK_LENDER,
    borrower: null,
    expiresAt: NOW + 10 * DAY,
  },
  {
    key: "book-big",
    state: "offer",
    amount: 4_000,
    ratioBps: 25_000,
    termDays: 90,
    end: { kind: "keepLending", until: NOW + 200 * DAY },
    lender: MOCK_LENDER,
    borrower: null,
    expiresAt: NOW + 200 * DAY,
  },
  // The Mock wallet as the lender side.
  {
    key: "lender-waiting",
    state: "offer",
    amount: 1_500,
    ratioBps: 30_000,
    termDays: 90,
    end: { kind: "payBack" },
    lender: MOCK_ADDRESS,
    borrower: null,
    expiresAt: NOW + 25 * DAY,
    updatedAt: NOW - 3 * DAY,
  },
  {
    key: "lender-expired",
    state: "offer",
    amount: 300,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    lender: MOCK_ADDRESS,
    borrower: null,
    expiresAt: NOW - DAY,
  },
  {
    key: "lender-reposted",
    state: "offer",
    amount: 800,
    ratioBps: 40_000,
    termDays: 30,
    end: { kind: "keepLending", until: NOW + 60 * DAY },
    cycle: 1,
    lender: MOCK_ADDRESS,
    borrower: null,
    expiresAt: NOW + 60 * DAY,
    earnedAda: 3,
    withdrawableAda: 1.2,
    updatedAt: NOW - 3_600_000,
  },
  {
    key: "lender-running",
    state: "active",
    amount: 1_000,
    ratioBps: 25_000,
    termDays: 30,
    end: { kind: "renewable" },
    openedAt: NOW - 40 * DAY,
    lender: MOCK_ADDRESS,
    borrower: MOCK_BORROWER,
    earnedAda: 9.4,
    withdrawableAda: 9.4,
  },
  {
    key: "lender-lent",
    state: "active",
    amount: 620,
    ratioBps: 30_000,
    termDays: 90,
    end: { kind: "payBack" },
    openedAt: NOW - 20 * DAY,
    lender: MOCK_ADDRESS,
    borrower: MOCK_BORROWER,
    earnedAda: 4.1,
    withdrawableAda: 4.1,
    rewardsTo: MOCK_PAYOUT,
  },
  {
    key: "lender-grace",
    state: "active",
    amount: 400,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    openedAt: NOW - 31 * DAY,
    lender: MOCK_ADDRESS,
    borrower: MOCK_BORROWER,
    earnedAda: 2.2,
    withdrawableAda: 0,
  },
  {
    key: "lender-claimable",
    state: "active",
    amount: 620,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    openedAt: NOW - 35 * DAY,
    lender: MOCK_ADDRESS,
    borrower: MOCK_BORROWER,
    earnedAda: 3.4,
    withdrawableAda: 3.4,
  },
  {
    key: "lender-proceeds",
    state: "ended",
    holds: "proceeds",
    outcome: "repaid",
    amount: 500,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    lender: MOCK_ADDRESS,
    borrower: null,
    earnedAda: 4.8,
    withdrawableAda: 0.6,
  },
  {
    key: "lender-collateral",
    state: "ended",
    holds: "collateral",
    outcome: "defaulted",
    amount: 700,
    ratioBps: 25_000,
    termDays: 90,
    end: { kind: "payBack" },
    lender: MOCK_ADDRESS,
    borrower: null,
    earnedAda: 11,
    withdrawableAda: 2,
  },
  {
    key: "lender-paid-out",
    state: "ended",
    holds: "nothing",
    outcome: "repaid",
    amount: 900,
    ratioBps: 30_000,
    termDays: 90,
    end: { kind: "payBack" },
    lender: MOCK_ADDRESS,
    borrower: null,
    proceedsTo: MOCK_PAYOUT,
    earnedAda: 7,
    withdrawableAda: 0,
  },
  // The Mock wallet as the borrower side.
  {
    key: "borrower-window",
    state: "active",
    amount: 620,
    ratioBps: 30_000,
    termDays: 90,
    end: { kind: "payBack" },
    openedAt: NOW - 87 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: "abstain",
    earnedAda: 12,
  },
  {
    key: "borrower-soon",
    state: "active",
    amount: 450,
    ratioBps: 30_000,
    termDays: 90,
    end: { kind: "keepLending", until: NOW + 100 * DAY },
    openedAt: NOW - 80 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: MOCK_DREP,
    earnedAda: 10,
  },
  {
    key: "borrower-lent",
    state: "active",
    amount: 1_200,
    ratioBps: 40_000,
    termDays: 180,
    end: { kind: "payBack" },
    openedAt: NOW - 30 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: "abstain",
    earnedAda: 6,
  },
  {
    key: "borrower-grace",
    state: "active",
    amount: 300,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    openedAt: NOW - 31 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: "no-confidence",
    earnedAda: 1.5,
  },
  {
    key: "borrower-claimable",
    state: "active",
    amount: 350,
    ratioBps: 25_000,
    termDays: 30,
    end: { kind: "payBack" },
    openedAt: NOW - 35 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: "abstain",
    earnedAda: 1.8,
  },
  {
    key: "borrower-running",
    state: "active",
    amount: 900,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "renewable" },
    openedAt: NOW - 50 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: null,
    earnedAda: 8,
  },
  {
    key: "borrower-noticed",
    state: "active",
    amount: 600,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "renewable" },
    openedAt: NOW - 50 * DAY,
    noticed: NOW - 50 * DAY + 3 * 30 * DAY,
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    drep: "abstain",
    earnedAda: 8,
  },
  {
    key: "borrower-defaulted",
    state: "ended",
    holds: "collateral",
    outcome: "defaulted",
    amount: 250,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    lender: MOCK_LENDER,
    borrower: MOCK_ADDRESS,
    orphan: true,
    earnedAda: 2,
  },
  // Closed: the Position page still answers.
  {
    key: "closed",
    state: "closed",
    outcome: "cancelled",
    amount: 100,
    ratioBps: 30_000,
    termDays: 30,
    end: { kind: "payBack" },
    lender: null,
    borrower: null,
  },
];

/** A seed as the backend's `PositionView` (parsed types: bigints). */
export function viewOf(s: Seed, i: number, now = NOW): PositionView {
  const id = hex(100 + i, 28);
  const principal = units(s.amount);
  const termMs = s.termDays * DAY;
  const collateral =
    s.state === "active" || s.holds === "collateral"
      ? collateralFor(principal, s.ratioBps, 5n * ADA, MOCK_PRICE)
      : null;
  const openedAt = s.state === "active" ? (s.openedAt ?? NOW) : null;
  const due =
    openedAt === null
      ? null
      : s.end.kind === "renewable"
        ? (s.noticed ?? null)
        : openedAt + termMs;
  const lovelace =
    RESERVE +
    (s.state === "active" || s.holds === "collateral"
      ? (collateral ?? 0n)
      : 0n);
  const heldPrincipal =
    s.state === "offer" || s.holds === "proceeds" ? principal : 0n;
  const earned = BigInt(Math.round((s.earnedAda ?? 0) * 1e6));
  const withdrawable = BigInt(Math.round((s.withdrawableAda ?? 0) * 1e6));
  const view: PositionView = {
    id,
    state: s.state,
    phase: "waiting",
    outcome: s.outcome ?? null,
    utxo:
      s.state === "closed"
        ? null
        : { txHash: hex(200 + i, 32), outputIndex: 0 },
    terms: {
      principal: PRINCIPAL,
      principalAmount: principal,
      ratioBps: s.ratioBps,
      minCollateralLovelace: 5n * ADA,
      termMs,
      termDays: s.termDays,
      end: s.end,
      rewardsTo: s.rewardsTo ?? null,
      proceedsTo: s.proceedsTo ?? null,
    },
    cycle: s.cycle ?? (s.state === "offer" ? 0 : 0),
    expiresAt: s.state === "offer" ? (s.expiresAt ?? NOW + 7 * DAY) : null,
    collateralLovelace: s.state === "active" ? collateral : null,
    openedAt,
    due,
    repayFrom: due === null ? null : due - CLOCK.repayWindowMs,
    claimFrom: due === null ? null : due + CLOCK.graceMs,
    renewal: null,
    clock: s.state === "active" ? CLOCK : null,
    holds: s.state === "ended" ? (s.holds ?? "nothing") : null,
    value: { lovelace, principal: heldPrincipal },
    reserveLovelace: RESERVE,
    units: {
      state: `${LOAN_POLICY}00${id}`,
      lender: `${LOAN_POLICY}01${id}`,
      borrower:
        s.state === "active" ? `${LOAN_POLICY}02${hex(300 + i, 28)}` : null,
    },
    holders: { lender: s.lender, borrower: s.orphan ? null : s.borrower },
    stake: {
      scriptHash: hex(400 + i, 28),
      rewardAddress: `stake_test17position${String(i).padStart(3, "0")}`,
      registered: s.state !== "closed",
      pool:
        s.state === "closed" ? null : (poolsFixture.pools[i % 2]?.id ?? null),
      drep: s.drep ?? null,
      withdrawableLovelace: withdrawable,
      earnedLovelace: earned,
      withdrawnLovelace: earned - withdrawable,
    },
    risk: riskFor(riskTable, s.ratioBps, s.termDays),
    estYieldPct: estYieldPct(configFixture.stakingRateEstimatePct, s.ratioBps),
    actions: { lender: [], borrower: [], anyone: [] },
    updatedAt: s.updatedAt ?? NOW - 2 * DAY,
  };
  const phase = phaseAt(view, now);
  const ctx = { now, dayMs: DAY };
  if (phase === "running" && openedAt !== null) {
    const k = Math.floor((now - openedAt) / termMs) + 1;
    const next = openedAt + k * termMs;
    view.renewal = { nextPeriodEnd: next, noticeBy: next - CLOCK.noticeMs };
  }
  return {
    ...view,
    phase,
    actions: {
      lender: enabledIds(lenderActions(view, phase, ctx)),
      borrower: enabledIds(borrowerActions(view, phase, ctx)),
      anyone: enabledIds(anyoneActions(view, phase, ctx)),
    },
  };
}

/** JSON as the wire carries it. */
export type Json =
  string | number | boolean | null | Json[] | { [key: string]: Json };

/** A parsed view back to the wire (amounts as decimal strings). */
export function wire(v: unknown): Json {
  return JSON.parse(
    JSON.stringify(v, (_k, x: unknown) =>
      typeof x === "bigint" ? x.toString() : x,
    ),
  ) as Json;
}

export const positionsFixture = (now = NOW) =>
  SEEDS.map((s, i) => viewOf(s, i, now));

export function eventsOf(v: PositionView): {
  type: string;
  txHash: string;
  time: number;
  cycle: number;
  detail: Record<string, string | number | null>;
}[] {
  const ev = (type: string, time: number, n: number) => ({
    type,
    txHash: hex(500 + n + v.id.charCodeAt(0), 32),
    time,
    cycle: v.cycle,
    detail: {},
  });
  const created = ev("created", v.updatedAt - 10 * DAY, 1);
  const out = [created];
  if (v.cycle > 0)
    out.push(
      ev("taken", v.updatedAt - 5 * DAY, 2),
      ev("reposted", v.updatedAt, 3),
    );
  if (v.openedAt !== null) out.push(ev("taken", v.openedAt, 4));
  if (
    v.state === "active" &&
    v.terms.end.kind === "renewable" &&
    v.due !== null
  )
    out.push(ev("notice", v.updatedAt, 5));
  if (v.state === "ended" || v.state === "closed") {
    out.push(ev("taken", v.updatedAt - 30 * DAY, 6));
    if (v.outcome === "repaid") out.push(ev("repaid", v.updatedAt, 7));
    if (v.outcome === "defaulted") out.push(ev("claimed", v.updatedAt, 8));
    if (v.state === "closed") out.push(ev("closed", v.updatedAt, 9));
  }
  return out;
}

export function stakeDetailOf(v: PositionView) {
  const per = v.stake.earnedLovelace / 6n;
  return {
    ...v.stake,
    perEpoch:
      v.stake.earnedLovelace === 0n
        ? []
        : Array.from({ length: 6 }, (_, i) => ({
            epoch: 590 + i,
            lovelace: per,
          })),
    withdrawals:
      v.stake.withdrawnLovelace === 0n
        ? []
        : [
            {
              txHash: hex(600, 32),
              time: NOW - 5 * DAY,
              lovelace: v.stake.withdrawnLovelace,
              treasuryLovelace: v.stake.withdrawnLovelace / 10n,
            },
          ],
    firstRewardEpoch: v.stake.earnedLovelace === 0n ? null : 590,
  };
}

/** Portfolio items for some addresses (INTERFACES.md 4.2). */
export function portfolioOf(addresses: string[], now = NOW) {
  const items: unknown[] = [];
  SEEDS.forEach((s, i) => {
    const v = viewOf(s, i, now);
    if (
      s.lender !== null &&
      addresses.includes(s.lender) &&
      s.state !== "closed"
    )
      items.push({
        side: "lender",
        unit: v.units.lender,
        heldBy: s.lender,
        positionId: v.id,
        cycle: null,
        current: true,
        position: v,
      });
    if (
      s.borrower !== null &&
      addresses.includes(s.borrower) &&
      (s.state === "active" || s.orphan)
    )
      items.push({
        side: "borrower",
        unit: v.units.borrower ?? `${LOAN_POLICY}02${hex(700 + i, 28)}`,
        heldBy: s.borrower,
        positionId: v.id,
        cycle: v.cycle,
        current: !s.orphan,
        position: v,
      });
  });
  return items;
}

export const statsFixture = {
  offeredPrincipal: "8250000000",
  lockedLovelace: "21500000000",
  activeLoans: 9,
  repaidLoans: 14,
  defaultedLoans: 2,
  treasuryLovelace: "61000000",
  syncing: false,
};

export const healthFixture = {
  ok: true,
  network: "preprod",
  tip: { slot: 123_456, time: NOW },
  indexer: { state: "synced", lagMs: 0 },
  priceUpdater: { state: "ok", lastRunAt: NOW - 120_000, lastError: null },
};

/** The principal's Mesh unit. */
export const PRINCIPAL_UNIT = `${POLICY}${TICKER_HEX}`;

export const MOCK_TX_HASH = hex(999, 32);
/** The id a mocked Create gives its new position. */
export const MOCK_NEW_POSITION_ID = hex(998, 28);
