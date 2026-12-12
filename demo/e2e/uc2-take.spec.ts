// UC2. Borrower takes an offer (spec 10, UC2): the pre-sign summary, "Loan open."; on chain the
// collateral is exactly the spec formula at the published price and due is opened_at + term.
// The app shows no voting (owner decision, 12 Dec), so its Take sets no vote certificate.
import { collateralFor } from "../src/price.js";
import { MIN_COLLATERAL_LOVELACE } from "../src/scenarios.js";
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, rest, waitFor } from "./support.js";
import {
  card,
  confirmSheet,
  COPY,
  DONE,
  ERRORS,
  fact,
  gotoPosition,
  nav,
  openBorrow,
} from "./ui.js";

const test = specTest("uc2");

test("UC2 SM-T05 SM-T07: the borrower sees the summary, with no vote, and the loan opens", async ({
  borrower,
  lender,
}) => {
  const chain = await chainFor("uc2");
  const id = await chain.offer({ amountUsdc: 40, ratioBps: 30_000, termMs: 30 * MINUTE });
  const sheet = await openBorrow(borrower, id);
  for (const [label, value] of COPY.summary) await expect(fact(sheet, label)).toHaveText(value);
  await expect(sheet.getByText(COPY.missWindow)).toBeVisible();
  // The price line sits in the sheet's Details, next to the other numbers.
  await sheet.getByText("Details", { exact: true }).click();
  await expect(sheet.getByText(COPY.publishedPrice).first()).toBeVisible();
  await expect(sheet.getByText(/vote|DRep/i)).toHaveCount(0);
  const price = await rest.price();
  if (price === null) throw new Error("no price");
  expect(await confirmSheet(borrower, /^Borrow/, DONE.borrow)).toMatch(DONE.borrow);

  const v = await waitFor(id, (p) => p?.state === "active", MINUTE, "the loan to be indexed");
  // SM-T05: max(floor, ceil(principal × ratio × 1e6 × den / (10000 × num))) at the price read.
  const want = collateralFor(40_000_000n, 30_000, MIN_COLLATERAL_LOVELACE, {
    num: BigInt(price.num),
    den: BigInt(price.den),
  });
  expect(BigInt(v.collateralLovelace ?? "0")).toBe(want);
  // SM-T07: due = opened_at + term; the borrower token is minted for cycle 0.
  expect(v.due).toBe((v.openedAt ?? 0) + 30 * MINUTE);
  expect(v.cycle).toBe(0);
  expect(v.holders.borrower).toBe(chain.address("borrower"));
  // No vote certificate from the app's Take.
  expect(v.stake.drep).toBeNull();
  expect(await chain.usdc("borrower")).toBeGreaterThanOrEqual(40_000_000n);

  await nav(borrower, "Portfolio");
  await expect(card(borrower, id)).toContainText(/Repay/);
  await nav(lender, "Portfolio");
  await expect(card(lender, id)).toBeVisible();
});

test("@full UC2 SM-T02 fails: an expired offer leaves the book and cannot be taken", async ({
  borrower,
}) => {
  const chain = await chainFor("uc2");
  const id = await chain.offer({ amountUsdc: 41, expiresInMs: 100_000 });
  await waitFor(id, (v) => v?.phase === "expired", 3 * MINUTE, "the offer to expire");
  await nav(borrower, "Borrow");
  await expect(card(borrower, id)).toHaveCount(0);
  await gotoPosition(borrower, id);
  await expect(borrower.getByText(ERRORS.expired).first()).toBeVisible();
  // Only Close and SetPayouts remain, for the lender side.
  const v = await rest.position(id);
  expect(v?.actions.anyone).not.toContain("take");
});
