// UC7. Default (spec 10, UC7): the borrower does not repay by due + grace; the lender side
// claims the ADA (or anyone does, when proceeds_to is set); the borrower token stays in the
// borrower's wallet, inert, and both sides see it in plain words.
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, rest, waitFor, waitPhase } from "./support.js";
import { act, ACTIONS, card, COPY, DONE, ERRORS, expectNoAction, gotoPosition, nav } from "./ui.js";

const test = specTest("uc7");

test("UC7 NP-06 SM-D01 SM-D02 SM-D04: after grace the lender claims; the borrower card says defaulted", async ({
  lender,
  borrower,
}) => {
  test.setTimeout(10 * MINUTE);
  const chain = await chainFor("uc7");
  const loan = await chain.loan({ amountUsdc: 80, termMs: 2 * MINUTE });

  // NP-06: before due + grace there is no claim, and the app says when.
  await gotoPosition(lender, loan.id);
  await expect(lender.getByText(ERRORS.claimFrom).first()).toBeVisible();
  await expectNoAction(lender, "Lender side", ACTIONS.claim);

  await waitPhase(loan.id, ["claimable"], 6 * MINUTE);
  // Too late to repay: the borrower is told plainly.
  await gotoPosition(borrower, loan.id);
  await expect(borrower.getByText(ERRORS.tooLate).first()).toBeVisible();
  await expectNoAction(borrower, "Borrower side", ACTIONS.repay);

  expect(await act(lender, loan.id, "Lender side", ACTIONS.claim, { done: DONE.claim })).toMatch(
    DONE.claim,
  );
  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the claim");
  expect(ended.holds).toBe("collateral");
  expect(ended.outcome).toBe("defaulted");
  // SM-D04: nothing burned; the borrower token is still in the borrower's wallet, inert.
  expect(await chain.holds("borrower", loan.units.borrower ?? "")).toBe(true);
  const items = await rest.portfolio([chain.address("borrower")]);
  const orphan = items.find((i) => i.positionId === loan.id);
  expect(orphan?.current).toBe(false);
  await nav(borrower, "Portfolio");
  await expect(card(borrower, loan.id)).toContainText(COPY.defaulted);
  await nav(lender, "Portfolio");
  await expect(card(lender, loan.id)).toContainText(COPY.defaulted);
});

test("@full UC7 SM-D03: with 'send repayments to', anyone may claim and the ADA goes there", async ({
  buyer,
}) => {
  test.setTimeout(8 * MINUTE);
  const chain = await chainFor("uc7");
  const loan = await chain.loan({ amountUsdc: 81, termMs: 2 * MINUTE, proceedsTo: "lender" });
  await waitPhase(loan.id, ["claimable"], 6 * MINUTE);
  const before = await chain.lovelace("lender");
  // The buyer holds no token of this position: a keeper, a stranger.
  await act(buyer, loan.id, "Anyone", ACTIONS.claim, { done: DONE.claim });
  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the claim");
  expect(ended.holds).toBe("nothing");
  expect(await chain.lovelace("lender")).toBeGreaterThanOrEqual(
    before + BigInt(loan.collateralLovelace ?? "0"),
  );
});

test("@full UC7 SM-D02 fails: without proceeds_to a stranger cannot claim", async ({ buyer }) => {
  test.setTimeout(8 * MINUTE);
  const chain = await chainFor("uc7");
  const loan = await chain.loan({ amountUsdc: 82, termMs: 2 * MINUTE });
  await waitPhase(loan.id, ["claimable"], 6 * MINUTE);
  await gotoPosition(buyer, loan.id);
  await expectNoAction(buyer, "Anyone", ACTIONS.claim);
  expect((await rest.position(loan.id))?.actions.anyone).not.toContain("claim");
});
