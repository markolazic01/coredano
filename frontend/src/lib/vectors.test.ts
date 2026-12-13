// The shared rule vectors (docs/v1/vectors/*.json, expected values from spec/v1.md) against the
// app's own rules. The SDK, backend and demo run the same tables.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { collateralFor, treasuryShare } from "./loan";
import { nextPeriodEnd, noticeDue, SUBMIT_MARGIN_MS } from "./position";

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
    readFileSync(
      resolve(process.cwd(), `../docs/v1/vectors/${name}.json`),
      "utf8",
    ),
  ) as Vectors[K];

const price = (p: Price) => ({ num: BigInt(p.num), den: BigInt(p.den) });

describe("shared rule vectors (docs/v1/vectors)", () => {
  const collateral = vectors("collateral");
  it.each(collateral.cases)("SM-T05 collateralFor: $case", (c) => {
    expect(
      collateralFor(
        BigInt(c.principal),
        c.ratioBps,
        BigInt(c.minCollateralLovelace),
        price(c.price),
      ),
    ).toBe(BigInt(c.collateral ?? ""));
  });
  it.each(collateral.refused)("SM-T05 collateralFor refuses $case", (c) => {
    expect(() =>
      collateralFor(
        BigInt(c.principal),
        c.ratioBps,
        BigInt(c.minCollateralLovelace),
        price(c.price),
      ),
    ).toThrow();
  });

  it.each(vectors("notice-due").cases)("SM-N03 noticeDue: $case", (c) => {
    expect(noticeDue(c.openedAt, c.termMs, c.noticeMs, c.upper)).toBe(c.due);
  });

  it.each(vectors("renewal").cases)("UC6 nextPeriodEnd: $case", (c) => {
    expect(nextPeriodEnd(c.openedAt, c.termMs, c.now)).toBe(c.nextPeriodEnd);
  });

  it.each(vectors("treasury").cases)(
    "SM-S08 EC-08 treasury share: $case",
    (c) => {
      expect(treasuryShare(BigInt(c.amount), c.shareBps)).toBe(BigInt(c.paid));
    },
  );

  it("constants", () => {
    expect(SUBMIT_MARGIN_MS).toBe(vectors("constants").SUBMIT_MARGIN_MS);
  });
});
