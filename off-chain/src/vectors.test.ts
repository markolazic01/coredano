// The shared rule vectors (docs/v1/vectors/*.json, expected values from spec/v1.md) against the
// SDK's own implementation. The backend, frontend and demo run the same tables.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  claimFrom,
  collateralFor,
  dueAtTake,
  MIN_RESERVE_LOVELACE,
  MIN_TREASURY_LOVELACE,
  nextPeriodEnd,
  noticeDue,
  renewalOf,
  repayWindow,
  SUBMIT_MARGIN_MS,
  treasuryShare,
  treasuryShareMin,
} from "./yieldloan/index.js";
import type { ActiveDatum, LoanTerms } from "./yieldloan/types.js";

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
  it.each(windows.dueAtTake)("SM-T07 dueAtTake: $case", (c) => {
    const end: LoanTerms["end"] =
      c.end === "keepLending" ? { kind: c.end, until: 0 } : { kind: c.end };
    expect(dueAtTake({ termMs: c.termMs, end }, c.openedAt)).toBe(c.due);
  });

  it.each(vectors("renewal").cases)("UC6 renewal: $case", (c) => {
    const d = active({
      openedAt: c.openedAt,
      termMs: c.termMs,
      noticeMs: c.noticeMs,
      renewable: true,
    });
    expect(nextPeriodEnd(d, c.now)).toBe(c.nextPeriodEnd);
    if (c.noticeBy !== undefined) expect(renewalOf(d, c.now)?.noticeBy).toBe(c.noticeBy);
  });

  it.each(vectors("treasury").cases)("SM-S08 EC-08 treasury share: $case", (c) => {
    expect(treasuryShareMin(BigInt(c.amount), c.shareBps)).toBe(BigInt(c.minimum));
    expect(treasuryShare(BigInt(c.amount), c.shareBps)).toBe(BigInt(c.paid));
  });

  it("constants", () => {
    const k = vectors("constants");
    expect(SUBMIT_MARGIN_MS).toBe(k.SUBMIT_MARGIN_MS);
    expect(MIN_RESERVE_LOVELACE).toBe(BigInt(k.MIN_RESERVE_LOVELACE));
    expect(MIN_TREASURY_LOVELACE).toBe(BigInt(k.MIN_TREASURY_LOVELACE));
  });
});
