// Wire-format fixtures (JSON as the backend sends it, INTERFACES.md section 4).
// Deterministic, so tests and the mocked dev server always show the same data.

const DAY = 86_400_000;
/** The moment the fixtures describe; `dev-mock` runs its clock from here. */
export const MOCK_NOW = Date.parse("2026-12-11T12:00:00Z");
const NOW = MOCK_NOW;
const iso = (ms: number) => new Date(ms).toISOString();
const hex = (seed: number, bytes: number) =>
  Array.from({ length: bytes }, (_, i) =>
    ((seed * 31 + i * 17) % 256).toString(16).padStart(2, "0"),
  ).join("");

export const MOCK_ADA_USD = 0.62;
export const MOCK_ADDRESS =
  "addr_test1qzdemoborrower000000000000000000000000000000000000000000";
export const MOCK_LENDER =
  "addr_test1qzdemolender0000000000000000000000000000000000000000000";
const POLICY = hex(7, 28);
const TICKER_HEX = "7455534443";

export const configFixture = {
  network: "devnet",
  deployedAt: iso(NOW - DAY),
  yieldloan: {
    scriptHash: hex(1, 28),
    address: "addr_test1wzyieldloanscript00000000000000000000000000000",
    referenceScript: { txHash: hex(2, 32), outputIndex: 0 },
  },
  settings: {
    policyId: hex(3, 28),
    tokenName: "",
    utxo: { txHash: hex(4, 32), outputIndex: 0 },
  },
  principal: {
    policyId: POLICY,
    assetName: TICKER_HEX,
    ticker: "tUSDC",
    decimals: 6,
  },
  params: {
    minDurationMs: 60_000,
    maxDurationMs: 31_536_000_000,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    minPrincipal: 1_000_000,
  },
  adaUsd: MOCK_ADA_USD,
};

interface OfferSeed {
  ada: number;
  loanSizePct: number;
  days: number;
  extraPct: number;
  lender?: string;
}

const OFFER_SEEDS: OfferSeed[] = [
  { ada: 2000, loanSizePct: 40, days: 30, extraPct: 0 },
  { ada: 5000, loanSizePct: 40, days: 90, extraPct: 0.5 },
  { ada: 1000, loanSizePct: 30, days: 30, extraPct: 0 },
  { ada: 3000, loanSizePct: 50, days: 60, extraPct: 1 },
  { ada: 8000, loanSizePct: 30, days: 90, extraPct: 0, lender: MOCK_ADDRESS },
  { ada: 1500, loanSizePct: 50, days: 30, extraPct: 0 },
];

function offerFixture(seed: OfferSeed, i: number) {
  const collateral = BigInt(seed.ada) * 1_000_000n;
  const principal = BigInt(
    Math.floor(seed.ada * MOCK_ADA_USD * (seed.loanSizePct / 100) * 1e6),
  );
  const repay =
    principal + (principal * BigInt(Math.round(seed.extraPct * 100))) / 10_000n;
  const lenderAddress = seed.lender ?? MOCK_LENDER;
  return {
    name: hex(100 + i, 32),
    utxo: { txHash: hex(200 + i, 32), outputIndex: 0 },
    lender: {
      address: lenderAddress,
      stake: { type: "key", hash: hex(300 + i, 28) },
    },
    principal: { policyId: POLICY, assetName: TICKER_HEX },
    principalAmount: principal.toString(),
    repayAmount: repay.toString(),
    collateralLovelace: collateral.toString(),
    durationMs: seed.days * DAY,
    expiresAt: iso(NOW + 7 * DAY),
    loanSizePct: seed.loanSizePct,
    lenderAprPct: Number(
      (
        2.08 / (seed.loanSizePct / 100) +
        (seed.extraPct * 365) / seed.days
      ).toFixed(2),
    ),
  };
}

export const offersFixture = OFFER_SEEDS.map(offerFixture);

function loanFixture(
  i: number,
  status: string,
  borrower: string,
  lender: string,
) {
  const base = offerFixture(
    { ada: 2500, loanSizePct: 40, days: 30, extraPct: 0, lender },
    50 + i,
  );
  // Dates agree with the status: the window is open for "repay-window", past
  // the grace for "claimable", and still ahead for the rest.
  const ago = status === "repay-window" ? 25 : status === "claimable" ? 40 : 20;
  const openedAt = NOW - ago * DAY - i * DAY;
  return {
    ...base,
    borrowerAddress: borrower,
    openedAt: iso(openedAt),
    repayFrom: iso(openedAt + 23 * DAY),
    defaultFrom: iso(openedAt + 33 * DAY),
    status,
    rewardsEarnedLovelace: String(1_400_000 + i * 300_000),
  };
}

export const loansFixture = {
  asBorrower: [
    loanFixture(0, "active", MOCK_ADDRESS, MOCK_LENDER),
    loanFixture(1, "repay-window", MOCK_ADDRESS, MOCK_LENDER),
  ],
  asLender: [
    loanFixture(2, "active", MOCK_LENDER, MOCK_ADDRESS),
    loanFixture(3, "claimable", MOCK_LENDER, MOCK_ADDRESS),
    loanFixture(4, "repaid", MOCK_LENDER, MOCK_ADDRESS),
  ],
};

export const statsFixture = {
  offeredPrincipal: offersFixture
    .reduce((s, o) => s + BigInt(o.principalAmount), 0n)
    .toString(),
  lockedLovelace: "12500000000",
  activeLoans: 3,
  repaidLoans: 4,
  defaultedLoans: 1,
  uniqueLenders: 3,
};

// A smooth, repeatable 180-day series around the mock price.
export const adaPriceFixture = {
  points: Array.from({ length: 180 }, (_, d) => ({
    t: iso(NOW - (179 - d) * DAY),
    usd: Number(
      (
        MOCK_ADA_USD *
        (1 + 0.18 * Math.sin(d / 23) - 0.08 * Math.cos(d / 9) + (179 - d) / 900)
      ).toFixed(4),
    ),
  })),
};

export const stakingYieldFixture = {
  points: Array.from({ length: 10 }, (_, i) => ({
    epoch: 590 + i,
    apyPct: Number((2.08 + 0.12 * Math.sin(i * 1.3)).toFixed(3)),
  })),
};

export const rewardsFixture = {
  totalLovelace: "5400000",
  perEpoch: Array.from({ length: 6 }, (_, i) => ({
    epoch: 594 + i,
    lovelace: "900000",
  })),
};

export const healthFixture = {
  ok: true,
  network: "devnet",
  tip: { slot: 123_456, time: iso(NOW) },
};

export const MOCK_TX_HASH = hex(999, 32);
