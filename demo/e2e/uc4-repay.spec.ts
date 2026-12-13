// UC4. Repay, fixed term ("Pay me back", spec 10, UC4). Before the window the borrower is told
// when repayment opens (no early repayment); inside it the borrower repays, the vote resets to
// abstain, and the principal waits at the position (Ended Proceeds) until the lender side
// closes, or goes straight to `proceeds_to` (Ended Nothing).
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, rest, waitFor, waitPhase } from "./support.js";
import { act, ACTIONS, card, DONE, ERRORS, expectNoAction, gotoPosition, nav } from "./ui.js";

const test = specTest("uc4");
test.describe.configure({ mode: "serial" });

test("UC4 SM-R02 NP-03 SM-R06 SM-R08 SM-S04 SM-R07: repay inside the window, then the lender collects", async ({
  borrower,
  lender,
}) => {
  const chain = await chainFor("uc4");
  const loan = await chain.loan({ amountUsdc: 50, termMs: 3 * MINUTE }, "borrower");
  expect(loan.phase).toBe("before-window");

  // NP-03: before the window there is no way to repay, and the app says when it opens.
  await gotoPosition(borrower, loan.id);
  await expect(borrower.getByText(ERRORS.tooEarly).first()).toBeVisible();
  await expectNoAction(borrower, "Borrower side", ACTIONS.repay);

  await waitPhase(loan.id, ["repay-window", "grace"], 5 * MINUTE);
  await gotoPosition(borrower, loan.id);
  await expect(borrower.getByText(/Repayment window open/)).toBeVisible();
  const collateralBefore = await chain.lovelace("borrower");
  expect(
    await act(borrower, loan.id, "Borrower side", ACTIONS.repay, { done: DONE.repay }),
  ).toMatch(DONE.repay);

  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the repayment");
  expect(ended.holds).toBe("proceeds");
  expect(ended.outcome).toBe("repaid");
  expect(ended.value.principal).toBe("50000000");
  // SM-R07, SM-S04: the stake script's vote went back to abstain in the same transaction.
  expect(ended.stake.drep).toBe("abstain");
  // SM-R08: the collateral came back to the borrower (less the fee).
  expect(await chain.lovelace("borrower")).toBeGreaterThan(
    collateralBefore + BigInt(loan.collateralLovelace ?? "0") - 2_000_000n,
  );
  // The borrower token is burned: no current borrower card is left.
  const items = await rest.portfolio([chain.address("borrower")]);
  expect(items.filter((i) => i.positionId === loan.id && i.current)).toEqual([]);

  // Ended(Proceeds): the lender side closes and takes the principal (UC8 from Ended).
  await nav(lender, "Portfolio");
  await expect(card(lender, loan.id)).toContainText(/Repaid/);
  const usdcBefore = await chain.usdc("lender");
  await act(lender, loan.id, "Lender side", ACTIONS.close, { done: DONE.close });
  await waitFor(loan.id, (v) => v?.state === "closed", MINUTE, "the close");
  expect(await chain.usdc("lender")).toBe(usdcBefore + 50_000_000n);
});

test("@full UC4 SM-R05: with 'send repayments to', the principal goes straight there", async ({
  borrower,
}) => {
  const chain = await chainFor("uc4");
  const loan = await chain.loan({ amountUsdc: 51, termMs: 2 * MINUTE, proceedsTo: "buyer" });
  await waitPhase(loan.id, ["repay-window", "grace"], 4 * MINUTE);
  const before = await chain.usdc("buyer");
  await act(borrower, loan.id, "Borrower side", ACTIONS.repay, { done: DONE.repay });
  const ended = await waitFor(loan.id, (v) => v?.state === "ended", MINUTE, "the repayment");
  expect(ended.holds).toBe("nothing");
  expect(ended.value.principal).toBe("0");
  expect(await chain.usdc("buyer")).toBe(before + 51_000_000n);
});

test("@full UC4 SM-R03 fails: only the borrower token holder can repay", async ({
  lender,
  buyer,
}) => {
  const chain = await chainFor("uc4");
  const loan = await chain.loan({ amountUsdc: 52, termMs: 2 * MINUTE });
  await waitPhase(loan.id, ["repay-window", "grace"], 4 * MINUTE);
  for (const page of [lender, buyer]) {
    await gotoPosition(page, loan.id);
    await expectNoAction(page, "Borrower side", ACTIONS.repay);
  }
  // The borrower still can: the button is there for the holder.
  const holder = await rest.position(loan.id);
  expect(holder?.actions.borrower).toContain("repay");
});
