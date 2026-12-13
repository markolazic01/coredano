// The shared rule vectors (docs/v1/vectors/*.json, expected values from spec/v1.md) against the
// backend's own rules (src/rules.ts). The SDK, frontend and demo run the same tables.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ActiveDatum, LoanTerms } from "../src/domain.js";
import {
  claimFrom,
  collateralFor,
  MIN_RESERVE_LOVELACE,
  noticeDue,
  renewal,
  repayWindow,
} from "../src/rules.js";

interface Price {
  num: string;
  den: string;
}
interface CollateralCase {
  case: string;
  principal: string;
  ratioBps: number;
  minCollateralLovelace: string;
  price: Price;
  collateral?: string;
}
interface NoticeCase {
  case: string;
  openedAt: number;
  termMs: number;
  noticeMs: number;
  upper: number;
  due: number;
}
interface WindowCase {
  case: string;
  due: number;
  repayWindowMs: number;
  graceMs: number;
  repayFrom: number;
  repayTo: number;
  claimFrom: number;
}
interface DueAtTakeCase {
  case: string;
  openedAt: number;
  termMs: number;
  end: "payBack" | "keepLending" | "renewable";
  due: number | null;
}
interface RenewalCase {
  case: string;
  openedAt: number;
  termMs: number;
  noticeMs: number;
  now: number;
  nextPeriodEnd: number;
  noticeBy?: number;
}
interface TreasuryCase {
  case: string;
  amount: string;
  shareBps: number;
  minimum: string;
  paid: string;
}
interface Vectors {
  collateral: { cases: CollateralCase[]; refused: CollateralCase[] };
  "notice-due": { cases: NoticeCase[] };
  windows: { windows: WindowCase[]; dueAtTake: DueAtTakeCase[] };
  renewal: { cases: RenewalCase[] };
  treasury: { cases: TreasuryCase[] };
  constants: {
    SUBMIT_MARGIN_MS: number;
    MIN_RESERVE_LOVELACE: string;
    MIN_TREASURY_LOVELACE: string;
  };
}

const vectors = <K extends keyof Vectors>(name: K): Vectors[K] =>
  JSON.parse(
    readFileSync(resolve(__dirname, `../../docs/v1/vectors/${name}.json`), "utf8"),
  ) as Vectors[K];

const terms = (t: Partial<LoanTerms>): LoanTerms => ({
  principal: { policyId: "", assetName: "" },
  principalAmount: 0n,
  ratioBps: 0,
  minCollateralLovelace: 0n,
  termMs: 1,
  end: { kind: "payBack" },
  rewardsTo: null,
  proceedsTo: null,
  ...t,
});

const active = (a: {
  openedAt?: number;
  termMs?: number;
  noticeMs?: number;
  due?: number | null;
  repayWindowMs?: number;
  graceMs?: number;
  renewable?: boolean;
}): ActiveDatum => ({
  state: "active",
  terms: terms({ termMs: a.termMs ?? 1, end: { kind: a.renewable ? "renewable" : "payBack" } }),
  cycle: 0,
  collateralLovelace: 0n,
  openedAt: a.openedAt ?? 0,
  due: a.due ?? null,
  clock: {
    repayWindowMs: a.repayWindowMs ?? 0,
    graceMs: a.graceMs ?? 0,
    noticeMs: a.noticeMs ?? 0,
  },
});

describe("shared rule vectors (docs/v1/vectors)", () => {
  const collateral = vectors("collateral");
  it.each(collateral.cases)("SM-T05 collateralFor: $case", (c) => {
    const t = terms({
      principalAmount: BigInt(c.principal),
      ratioBps: c.ratioBps,
      minCollateralLovelace: BigInt(c.minCollateralLovelace),
    });
    expect(collateralFor(t, { num: BigInt(c.price.num), den: BigInt(c.price.den) })).toBe(
      BigInt(c.collateral ?? ""),
    );
  });
  it.each(collateral.refused)("SM-T05 collateralFor refuses $case", (c) => {
    const t = terms({ principalAmount: BigInt(c.principal), ratioBps: c.ratioBps });
    expect(() =>
      collateralFor(t, { num: BigInt(c.price.num), den: BigInt(c.price.den) }),
    ).toThrow();
  });

  it.each(vectors("notice-due").cases)("SM-N03 noticeDue: $case", (c) => {
    const d = active({
      openedAt: c.openedAt,
      termMs: c.termMs,
      noticeMs: c.noticeMs,
      renewable: true,
    });
    expect(noticeDue(d, c.upper)).toBe(c.due);
  });

  const windows = vectors("windows");
  it.each(windows.windows)("SM-R02 SM-D01 repayWindow and claimFrom: $case", (c) => {
    const d = active({ due: c.due, repayWindowMs: c.repayWindowMs, graceMs: c.graceMs });
    expect(repayWindow(d)).toEqual({ from: c.repayFrom, to: c.repayTo });
    expect(claimFrom(d)).toBe(c.claimFrom);
  });
  it("SM-R01 no window and no claim without a due date", () => {
    const d = active({ due: null, renewable: true });
    expect(repayWindow(d)).toBeNull();
    expect(claimFrom(d)).toBeNull();
  });
  it.each(vectors("renewal").cases)("UC6 renewal: $case", (c) => {
    const d = active({
      openedAt: c.openedAt,
      termMs: c.termMs,
      noticeMs: c.noticeMs,
      renewable: true,
    });
    expect(renewal(d, c.now)?.nextPeriodEnd).toBe(c.nextPeriodEnd);
    if (c.noticeBy !== undefined) expect(renewal(d, c.now)?.noticeBy).toBe(c.noticeBy);
  });

  it("constants", () => {
    const k = vectors("constants");
    expect(MIN_RESERVE_LOVELACE).toBe(BigInt(k.MIN_RESERVE_LOVELACE));
  });
});
