// UC1. Lender posts an offer (spec 10, UC1). Through the Lend screen: amount, term, collateral,
// end of term; the risk line; "Offer live. Waiting for a borrower."; the offer in the book with
// its badges; the lender's Portfolio card; the stake script registered and delegated.
import { chainFor, expect, specTest } from "./fixtures.js";
import { rest, uniqueAmount } from "./support.js";
import {
  card,
  confirmSheet,
  confirmSheetFails,
  DONE,
  ERRORS,
  fillLend,
  nav,
  offerPanel,
  ACTIONS,
} from "./ui.js";

const test = specTest("uc1");

/** The position the lender just posted, found by holder and amount. */
async function posted(lenderAddress: string, amount: number) {
  const units = (BigInt(amount) * 1_000_000n).toString();
  await expect
    .poll(
      async () =>
        (await rest.positions("offer")).filter(
          (v) => v.holders.lender === lenderAddress && v.terms.principalAmount === units,
        ).length,
      { timeout: 60_000 },
    )
    .toBe(1);
  const [v] = (await rest.positions("offer")).filter(
    (p) => p.holders.lender === lenderAddress && p.terms.principalAmount === units,
  );
  if (v === undefined) throw new Error("posted offer not found");
  return v;
}

test("UC1 SM-C01 SM-C02 SM-S01: Pay me back offer goes live, in the book, with its risk", async ({
  lender,
  borrower,
}) => {
  const chain = await chainFor("uc1");
  const amount = uniqueAmount(100);
  await fillLend(lender, { amount, termDays: 30, ratioPct: 300, end: "Pay me back" });
  // Risk line from docs/v1/backtest/risk.json: 300% for 30 days is safe, covers a 66.7% fall.
  await expect(offerPanel(lender).getByText(/Safe/)).toBeVisible();
  await expect(
    lender
      .getByRole("region", { name: "Your offer" })
      .getByText(/covered unless ADA falls more than 66\.7%/),
  ).toBeVisible();
  await expect(
    lender
      .getByRole("region", { name: "Your offer" })
      .getByText(/about [\d.]+% a year in ADA while lent/),
  ).toBeVisible();
  await offerPanel(lender).getByRole("button", { name: ACTIONS.post }).click();
  expect(await confirmSheet(lender, ACTIONS.post, DONE.post)).toMatch(DONE.post);

  const v = await posted(chain.address("lender"), amount);
  expect(v.state).toBe("offer");
  expect(v.phase).toBe("waiting");
  expect(v.cycle).toBe(0);
  expect(v.value.principal).toBe((BigInt(amount) * 1_000_000n).toString());
  expect(v.terms.ratioBps).toBe(30_000);
  expect(v.terms.termDays).toBe(30);
  expect(v.terms.end.kind).toBe("payBack");
  // SM-S01, SM-C05: the stake script is registered and delegated by Create itself.
  expect(v.stake.registered).toBe(true);
  expect(v.stake.pool).not.toBeNull();

  await nav(borrower, "Borrow");
  const row = card(borrower, v.id);
  await expect(row).toContainText(/30 d(ays)?\b/);
  await expect(row).toContainText("300%");
  await expect(row).toContainText("Safe");

  await nav(lender, "Portfolio");
  await expect(card(lender, v.id)).toContainText(/Waiting for a borrower/);
});

test("UC1 Keep lending and Renewable offers carry their badges", async ({ lender, borrower }) => {
  const chain = await chainFor("uc1");
  const keepAmount = uniqueAmount(200);
  await fillLend(lender, {
    amount: keepAmount,
    termDays: 90,
    ratioPct: 250,
    end: "Keep lending until",
    untilDays: 120,
  });
  await expect(offerPanel(lender).getByText(/Balanced/)).toBeVisible();
  await offerPanel(lender).getByRole("button", { name: ACTIONS.post }).click();
  await confirmSheet(lender, ACTIONS.post, DONE.post);
  const keep = await posted(chain.address("lender"), keepAmount);
  expect(keep.terms.end.kind).toBe("keepLending");

  const renewAmount = uniqueAmount(300);
  await fillLend(lender, {
    amount: renewAmount,
    termDays: 180,
    ratioPct: 250,
    end: "Renew with the same borrower",
  });
  await expect(offerPanel(lender).getByText(/Aggressive/)).toBeVisible();
  await offerPanel(lender).getByRole("button", { name: ACTIONS.post }).click();
  await confirmSheet(lender, ACTIONS.post, DONE.post);
  const renew = await posted(chain.address("lender"), renewAmount);
  expect(renew.terms.end.kind).toBe("renewable");

  await nav(borrower, "Borrow");
  await expect(card(borrower, keep.id)).toContainText("Keep lending");
  await expect(card(borrower, renew.id)).toContainText("Renewable");
});

test("UC1 custom payouts are shown on the offer (rewards_to, proceeds_to)", async ({ lender }) => {
  const chain = await chainFor("uc1");
  const amount = uniqueAmount(400);
  await fillLend(lender, {
    amount,
    termDays: 30,
    ratioPct: 400,
    end: "Pay me back",
    rewardsTo: chain.address("buyer"),
    proceedsTo: chain.address("buyer"),
  });
  await offerPanel(lender).getByRole("button", { name: ACTIONS.post }).click();
  await confirmSheet(lender, ACTIONS.post, DONE.post);
  const v = await posted(chain.address("lender"), amount);
  expect(v.terms.rewardsTo).toBe(chain.address("buyer"));
  expect(v.terms.proceedsTo).toBe(chain.address("buyer"));
});

test("UC1 fails: more tUSDC than the wallet holds is refused before signing", async ({
  lender,
}) => {
  await fillLend(lender, {
    amount: 10_000_000,
    termDays: 30,
    ratioPct: 300,
    end: "Pay me back",
  });
  // Refused before signing: Post stays disabled and the panel says why.
  await expect(offerPanel(lender).getByRole("button", { name: ACTIONS.post })).toBeDisabled();
  await expect(offerPanel(lender).getByText(ERRORS.notEnough)).toBeVisible();
});

test("@full UC1 SM-C03 fails: an amount under the minimum principal is outside the allowed range", async ({
  lender,
}) => {
  const form = await fillLend(lender, {
    amount: 0.5,
    termDays: 30,
    ratioPct: 300,
    end: "Pay me back",
  });
  // Either the form refuses it, or the SDK does at signing: never a transaction.
  const post = offerPanel(lender).getByRole("button", { name: ACTIONS.post });
  if (await post.isEnabled()) {
    await post.click();
    await confirmSheetFails(lender, ACTIONS.post, ERRORS.badTerms);
  } else {
    await expect(form.getByText(ERRORS.badTerms).first()).toBeVisible();
  }
});
