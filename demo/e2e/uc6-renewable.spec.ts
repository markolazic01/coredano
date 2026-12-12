// UC6. Renewable loan (spec 10, UC6): no deadline and no repayment until someone gives notice;
// the app shows "Renews on [period end]; give notice by [...]"; either side gives notice once;
// due becomes the first period end at least notice_ms away; then it behaves as UC4.
import { validNoticeDue } from "../src/checks.js";
import { DEVNET_CLOCK } from "../src/clock.js";
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, rest, waitFor, waitPhase } from "./support.js";
import { act, ACTIONS, COPY, DONE, expectNoAction, gotoPosition } from "./ui.js";

const test = specTest("uc6");

test("UC6 SM-R01 NP-07 SM-N01 SM-N02 SM-N03 NP-09: borrower gives notice, then repays", async ({
  borrower,
  lender,
}) => {
  test.setTimeout(10 * MINUTE);
  const chain = await chainFor("uc6");
  const loan = await chain.loan({ amountUsdc: 70, termMs: 2 * MINUTE, end: "renewable" });
  expect(loan.phase).toBe("running");
  expect(loan.due).toBeNull();

  // Running: renews by itself, no repayment (SM-R01) and no claim (NP-07).
  await gotoPosition(borrower, loan.id);
  await expect(borrower.getByText(COPY.renews).first()).toBeVisible();
  await expectNoAction(borrower, "Borrower side", ACTIONS.repay);
  await gotoPosition(lender, loan.id);
  await expectNoAction(lender, "Lender side", ACTIONS.claim);

  const noticeAt = Date.now();
  expect(
    await act(borrower, loan.id, "Borrower side", ACTIONS.notice, { done: DONE.notice }),
  ).toMatch(DONE.notice);
  const noticed = await waitFor(loan.id, (v) => v?.due !== null, MINUTE, "the notice");
  // SM-N03: a period end at least notice_ms after the notice; nothing else changed (NP-08).
  expect(
    validNoticeDue(
      noticed.due ?? 0,
      noticed.openedAt ?? 0,
      2 * MINUTE,
      noticeAt,
      DEVNET_CLOCK.noticeMs,
    ),
  ).toBe(true);
  expect([noticed.cycle, noticed.collateralLovelace, noticed.terms]).toEqual([
    loan.cycle,
    loan.collateralLovelace,
    loan.terms,
  ]);

  // NP-09: notice is given once; neither side is offered it again.
  await gotoPosition(borrower, loan.id);
  await expect(borrower.getByText(COPY.noticeGiven).first()).toBeVisible();
  await expectNoAction(borrower, "Borrower side", ACTIONS.notice);
  await gotoPosition(lender, loan.id);
  await expectNoAction(lender, "Lender side", ACTIONS.notice);

  // Then it is a fixed loan: repay in the window (UC4).
  await waitPhase(loan.id, ["repay-window", "grace"], 6 * MINUTE);
  await act(borrower, loan.id, "Borrower side", ACTIONS.repay, { done: DONE.repay });
  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the repayment");
  expect(ended.holds).toBe("proceeds");
});

test("@full UC6 SM-N02: the lender side can give notice too", async ({ lender }) => {
  const chain = await chainFor("uc6");
  const loan = await chain.loan({ amountUsdc: 71, termMs: 2 * MINUTE, end: "renewable" });
  await act(lender, loan.id, "Lender side", ACTIONS.notice, { done: DONE.notice });
  const v = await waitFor(loan.id, (p) => p?.due !== null, MINUTE, "the notice");
  expect(v.renewal).toBeNull();
  expect(v.actions.lender).not.toContain("giveNotice");
});

test("@full UC6 SM-N01 fails: a Pay me back loan never offers notice", async ({
  borrower,
  lender,
}) => {
  const chain = await chainFor("uc6");
  const loan = await chain.loan({ amountUsdc: 72, termMs: 30 * MINUTE });
  for (const [page, s] of [
    [borrower, "Borrower side"],
    [lender, "Lender side"],
  ] as const) {
    await gotoPosition(page, loan.id);
    await expectNoAction(page, s, ACTIONS.notice);
  }
  expect((await rest.position(loan.id))?.renewal).toBeNull();
});
