// UC8. Close (spec 10, UC8): from Offer (cancel) or Ended the lender side burns the state and
// lender tokens, takes everything left, withdraws the remaining rewards with the treasury
// share and deregisters the stake script (deposit back). Never from Active.
import { treasuryMinimum } from "../src/checks.js";
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, rest, waitFor, waitPhase } from "./support.js";
import { act, ACTIONS, DONE, expectNoAction, gotoPosition } from "./ui.js";

const test = specTest("uc8");

test("UC8 SM-X01 SM-X02 SM-X03 SM-S09: cancel an offer, get the tUSDC and the deposit back", async ({
  lender,
}) => {
  const chain = await chainFor("uc8");
  const id = await chain.offer({ amountUsdc: 90, termMs: 30 * MINUTE });
  const usdcBefore = await chain.usdc("lender");
  expect(await act(lender, id, "Lender side", ACTIONS.close, { done: DONE.close })).toMatch(
    DONE.close,
  );
  const v = await waitFor(id, (p) => p?.state === "closed", MINUTE, "the close");
  expect(v.outcome).toBe("cancelled");
  expect(v.utxo).toBeNull();
  // SM-X03, SM-S09: the stake script is deregistered in the same transaction.
  expect(v.stake.registered).toBe(false);
  expect(await chain.usdc("lender")).toBe(usdcBefore + 90_000_000n);
  // The lender token is burned.
  expect(await chain.holds("lender", v.units.lender)).toBe(false);
});

test("@full UC8 EC-10: close after a repaid loan withdraws trailing rewards with the treasury share", async ({
  lender,
}) => {
  test.setTimeout(14 * MINUTE);
  const chain = await chainFor("uc8");
  const loan = await chain.loan({ amountUsdc: 91, ratioBps: 40_000, termMs: 4 * MINUTE });
  await waitPhase(loan.id, ["repay-window", "grace"], 6 * MINUTE);
  await chain.step(loan.id, "repay", "borrower");
  // Rewards keep landing for about two epochs after the collateral leaves (spec UC8).
  await waitFor(
    loan.id,
    (v) => BigInt(v?.stake.withdrawableLovelace ?? "0") > 0n,
    6 * MINUTE,
    "trailing rewards",
  ).catch(() => null);
  const before = await rest.stake(loan.id);
  await act(lender, loan.id, "Lender side", ACTIONS.close, { done: DONE.close });
  const v = await waitFor(loan.id, (p) => p?.state === "closed", MINUTE, "the close");
  expect(v.stake.registered).toBe(false);
  const after = await rest.stake(loan.id);
  const withdrawable = BigInt(before.withdrawableLovelace);
  if (withdrawable > 0n) {
    const last = after.withdrawals.at(-1);
    expect(BigInt(last?.lovelace ?? "0")).toBeGreaterThanOrEqual(withdrawable);
    expect(BigInt(last?.treasuryLovelace ?? "0")).toBeGreaterThanOrEqual(
      treasuryMinimum(withdrawable, 1_000),
    );
  }
  expect(after.withdrawableLovelace).toBe("0");
});

test("@full UC8 SM-X01 fails: an active loan cannot be closed", async ({ lender }) => {
  const chain = await chainFor("uc8");
  const loan = await chain.loan({ amountUsdc: 92, termMs: 30 * MINUTE });
  await gotoPosition(lender, loan.id);
  await expectNoAction(lender, "Lender side", ACTIONS.close);
  expect((await rest.position(loan.id))?.actions.lender).not.toContain("close");
});

test("@full UC8 SM-X02 fails: only the lender token holder can close", async ({
  borrower,
  buyer,
}) => {
  const chain = await chainFor("uc8");
  const id = await chain.offer({ amountUsdc: 93, termMs: 30 * MINUTE });
  for (const page of [borrower, buyer]) {
    await gotoPosition(page, id);
    await expectNoAction(page, "Lender side", ACTIONS.close);
  }
});
