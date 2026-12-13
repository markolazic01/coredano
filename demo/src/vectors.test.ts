// The shared rule vectors (docs/v1/vectors/*.json, expected values from spec/v1.md) against the
// demo's own oracles. The SDK, backend and frontend run the same tables.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { treasuryMinimum, treasuryPaid } from "./checks.js";
import { dueAtTake, noticeDue, renewal, timeline } from "./clock.js";
import { collateralFor } from "./price.js";
import { SUBMIT_MARGIN_MS } from "./story.js";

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
      fileURLToPath(new URL(`../../docs/v1/vectors/${name}.json`, import.meta.url)),
      "utf8",
    ),
  ) as Vectors[K];

const price = (p: Price) => ({ num: BigInt(p.num), den: BigInt(p.den) });

void describe("shared rule vectors (docs/v1/vectors)", () => {
  const collateral = vectors("collateral");
  for (const c of collateral.cases)
    void it(`SM-T05 collateralFor: ${c.case}`, () => {
      assert.equal(
        collateralFor(
          BigInt(c.principal),
          c.ratioBps,
          BigInt(c.minCollateralLovelace),
          price(c.price),
        ),
        BigInt(c.collateral ?? ""),
      );
    });
  for (const c of collateral.refused)
    void it(`SM-T05 collateralFor refuses ${c.case}`, () => {
      assert.throws(() =>
        collateralFor(
          BigInt(c.principal),
          c.ratioBps,
          BigInt(c.minCollateralLovelace),
          price(c.price),
        ),
      );
    });

  for (const c of vectors("notice-due").cases)
    void it(`SM-N03 noticeDue: ${c.case}`, () => {
      assert.equal(noticeDue(c.openedAt, c.termMs, c.upper, c.noticeMs), c.due);
    });

  const windows = vectors("windows");
  for (const c of windows.windows)
    void it(`SM-R02 SM-D01 timeline: ${c.case}`, () => {
      const t = timeline(c.due, {
        repayWindowMs: c.repayWindowMs,
        graceMs: c.graceMs,
        noticeMs: 0,
      });
      assert.deepEqual([t.repayFrom, t.claimFrom], [c.repayFrom, c.claimFrom]);
    });
  for (const c of windows.dueAtTake)
    void it(`SM-T07 dueAtTake: ${c.case}`, () => {
      assert.equal(dueAtTake(c.openedAt, c.termMs, c.end === "renewable"), c.due);
    });

  for (const c of vectors("renewal").cases)
    void it(`UC6 renewal: ${c.case}`, () => {
      const r = renewal(c.openedAt, c.termMs, c.now, c.noticeMs);
      assert.equal(r.nextPeriodEnd, c.nextPeriodEnd);
      if (c.noticeBy !== undefined) assert.equal(r.noticeBy, c.noticeBy);
    });

  for (const c of vectors("treasury").cases)
    void it(`SM-S08 EC-08 treasury share: ${c.case}`, () => {
      assert.equal(treasuryMinimum(BigInt(c.amount), c.shareBps), BigInt(c.minimum));
      assert.equal(treasuryPaid(BigInt(c.amount), c.shareBps), BigInt(c.paid));
    });

  void it("constants", () => {
    assert.equal(SUBMIT_MARGIN_MS, vectors("constants").SUBMIT_MARGIN_MS);
  });
});
