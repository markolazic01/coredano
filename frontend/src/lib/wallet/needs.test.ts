// FUNDS-1: every action's wallet needs, per asset, and the one check all buttons go through.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { offerRow, view } from "../../test/views";
import { fillability, type BookContext } from "../offerBook";
import type { TxAction } from "../tx/summary";
import type { Funds } from "./funds";
import {
  checkFunds,
  FEE_LOVELACE,
  fundsReason,
  needOf,
  type FundsState,
} from "./needs";

const U = { ticker: "tUSDC", decimals: 6 };
const ADA = 1_000_000n;
const offer = offerRow("book-safe");
const loan = view("borrower-window");
const lent = view("lender-lent");

const amount = fc.bigInt({ min: 0n, max: 20_000n * ADA });

const actionArb: fc.Arbitrary<TxAction> = fc.oneof(
  amount.map((c): TxAction => ({
    kind: "take",
    offer: { ...offer, quote: { collateralLovelace: c, priceAsOf: 0 } },
  })),
  amount.map((p): TxAction => ({
    kind: "create",
    terms: {
      principalAmount: p,
      ratioBps: 15_000,
      minCollateralLovelace: 5n * ADA,
      termMs: 1,
      end: { kind: "payBack" },
      rewardsTo: null,
      proceedsTo: null,
    },
    expiresAt: 0,
    pool: "pool",
  })),
  amount.map((p): TxAction => ({
    kind: "repay",
    position: { ...loan, terms: { ...loan.terms, principalAmount: p } },
  })),
  fc.constantFrom<TxAction>(
    { kind: "claim", position: lent },
    { kind: "close", position: lent },
    { kind: "withdraw", position: lent },
    { kind: "giveNotice", position: lent, as: "lender" },
    { kind: "setPayouts", position: lent, rewardsTo: null, proceedsTo: null },
    {
      kind: "transfer",
      position: lent,
      side: "lender",
      unit: "u",
      to: "addr",
    },
  ),
);

const fundsArb: fc.Arbitrary<Funds> = fc.record({
  spendableLovelace: amount,
  principal: amount,
  hasCollateral: fc.boolean(),
});

describe("FUNDS-1: what each action needs from the wallet", () => {
  it("FUNDS-1: every ok has enough of every asset; every short case is off with a reason naming the asset", () => {
    fc.assert(
      fc.property(actionArb, fundsArb, (action, have) => {
        const need = needOf(action);
        expect(need).not.toBeNull();
        if (need === null) return;
        const c = checkFunds(action, { state: "ready", data: have });
        const adaShort = have.spendableLovelace < need.lovelace;
        const tokShort = have.principal < need.principal;
        if (c.kind === "ok") {
          expect(adaShort || tokShort).toBe(false);
          expect(!need.collateralUtxo || have.hasCollateral).toBe(true);
          expect(c.ok.action).toBe(action);
          return;
        }
        const why = fundsReason(c, U);
        expect(why).not.toBeNull();
        if (adaShort)
          expect(why).toMatch(/Not enough ADA: needs [\d,]+, you have [\d,]+/);
        if (tokShort) expect(why).toMatch(/Not enough tUSDC: needs/);
        if (!adaShort && !tokShort) expect(c.kind).toBe("no-collateral");
      }),
      { numRuns: 500 },
    );
  });

  it("FUNDS-1: balances loading, erroring or absent never give a FundsOk", () => {
    fc.assert(
      fc.property(
        actionArb,
        fc.constantFrom<FundsState | null>(
          { state: "loading" },
          { state: "error" },
          null,
        ),
        (action, funds) => {
          expect(checkFunds(action, funds).kind).not.toBe("ok");
        },
      ),
    );
    expect(
      fundsReason(
        checkFunds({ kind: "claim", position: lent }, { state: "loading" }),
        U,
      ),
    ).toBe("Checking your wallet…");
  });

  it("FUNDS-1: the owner's case: 86 ADA cannot lock 9,724", () => {
    const action: TxAction = {
      kind: "take",
      offer: {
        ...offer,
        quote: { collateralLovelace: 9_724n * ADA, priceAsOf: 0 },
      },
    };
    const c = checkFunds(action, {
      state: "ready",
      data: {
        spendableLovelace: 86n * ADA,
        principal: 0n,
        hasCollateral: true,
      },
    });
    expect(c.kind).toBe("short");
    expect(fundsReason(c, U)).toBe("Not enough ADA: needs 9,726, you have 86");
  });

  it("FUNDS-1: a fees-only action needs a fee", () => {
    const c = checkFunds(
      { kind: "withdraw", position: lent },
      {
        state: "ready",
        data: {
          spendableLovelace: FEE_LOVELACE - 1n,
          principal: 0n,
          hasCollateral: false,
        },
      },
    );
    expect(fundsReason(c, U)).toMatch(/^Not enough ADA: needs 1, you have 0$/);
  });

  it("FUNDS-1: the offer book's fillable rows are exactly the takes the check passes", () => {
    const ctx = (w: Funds): BookContext => ({
      now: 0,
      paused: false,
      priceFresh: true,
      wallet: { ...w, address: "someone-else" },
      wrongNetwork: false,
      pending: new Set(),
    });
    fc.assert(
      fc.property(amount, fundsArb, (c, w) => {
        const row = {
          ...offer,
          quote: { collateralLovelace: c, priceAsOf: 0 },
        };
        const f = fillability(row, ctx(w));
        const k = checkFunds(
          { kind: "take", offer: row },
          { state: "ready", data: w },
        ).kind;
        if (f.kind === "expiring" || f.kind === "own") return;
        expect(f.kind === "fillable").toBe(k === "ok");
      }),
    );
  });
});
