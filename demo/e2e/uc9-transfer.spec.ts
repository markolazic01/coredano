// UC9. Sell or transfer a side (spec 10, UC9): either token can be sent to any address; the new
// holder gets that side's rights at once and the old holder loses them (EC-11). The app warns
// that custom payouts keep paying the old address, and that a wrong address is permanent.
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, rest, waitFor, waitPhase } from "./support.js";
import { act, ACTIONS, card, COPY, DONE, expectNoAction, gotoPosition, nav } from "./ui.js";

const test = specTest("uc9");

test("UC9 EC-11: the lender side is sold; the buyer changes payouts and claims, the seller cannot", async ({
  lender,
  buyer,
}) => {
  test.setTimeout(12 * MINUTE);
  const chain = await chainFor("uc9");
  // A custom rewards address, so the transfer sheet must warn about it. The term leaves the
  // transfer and the payout change time before the repay window opens (SM-P04, SEC-01).
  const loan = await chain.loan({ amountUsdc: 100, termMs: 4 * MINUTE, rewardsTo: "lender" });
  // spec 5 (Transfer): the custom-payout warning is on every card.
  await nav(lender, "Portfolio");
  await expect(card(lender, loan.id).getByText(COPY.customPayouts).first()).toBeVisible({
    timeout: 60_000,
  });

  await act(lender, loan.id, "Lender side", ACTIONS.transfer, {
    fill: async (sheet) => {
      await expect(sheet.getByText(COPY.customPayouts).first()).toBeVisible();
      await expect(sheet.getByText(COPY.permanent).first()).toBeVisible();
      await sheet.getByRole("textbox", { name: "To address" }).fill(chain.address("buyer"));
    },
  });
  await waitFor(
    loan.id,
    (v) => v?.holders.lender === chain.address("buyer"),
    MINUTE,
    "the transfer",
  );
  expect(await chain.holds("buyer", loan.units.lender)).toBe(true);

  // At once: the buyer's Portfolio has the lender card; the seller's has none.
  await nav(buyer, "Portfolio");
  await expect(card(buyer, loan.id)).toBeVisible();
  const sellerItems = await rest.portfolio([chain.address("lender")]);
  expect(sellerItems.filter((i) => i.positionId === loan.id && i.side === "lender")).toEqual([]);

  // The buyer points the rewards back to the token (SetPayouts by the new holder, SM-P01).
  await act(buyer, loan.id, "Lender side", ACTIONS.payouts, {
    fill: async (sheet) => {
      await sheet.getByRole("textbox", { name: "Send rewards to" }).fill("");
    },
  });
  await waitFor(loan.id, (v) => v?.terms.rewardsTo === null, MINUTE, "the payouts change");

  // EC-11: after grace the new holder claims; the old holder is offered nothing.
  await waitPhase(loan.id, ["claimable"], 8 * MINUTE);
  await gotoPosition(lender, loan.id);
  await expectNoAction(lender, "Lender side", ACTIONS.claim);
  await act(buyer, loan.id, "Lender side", ACTIONS.claim, { done: DONE.claim });
  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the claim");
  expect(ended.holds).toBe("collateral");
});

test("UC9: the borrower side is sold; the buyer repays, the seller cannot", async ({
  borrower,
  buyer,
}) => {
  test.setTimeout(8 * MINUTE);
  const chain = await chainFor("uc9");
  const loan = await chain.loan({ amountUsdc: 101, termMs: 3 * MINUTE });
  const unit = loan.units.borrower ?? "";
  await act(borrower, loan.id, "Borrower side", ACTIONS.transfer, {
    fill: async (sheet) => {
      await expect(sheet.getByText(COPY.permanent).first()).toBeVisible();
      await sheet.getByRole("textbox", { name: "To address" }).fill(chain.address("buyer"));
    },
  });
  await waitFor(
    loan.id,
    (v) => v?.holders.borrower === chain.address("buyer"),
    MINUTE,
    "the transfer",
  );
  expect(await chain.holds("buyer", unit)).toBe(true);

  await waitPhase(loan.id, ["repay-window", "grace"], 5 * MINUTE);
  await gotoPosition(borrower, loan.id);
  await expectNoAction(borrower, "Borrower side", ACTIONS.repay);
  await act(buyer, loan.id, "Borrower side", ACTIONS.repay, { done: DONE.repay });
  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the repayment");
  expect(ended.outcome).toBe("repaid");
  expect(await chain.holds("buyer", unit)).toBe(false);
});
