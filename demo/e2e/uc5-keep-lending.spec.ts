// UC5. Repay with "Keep lending until U" (spec 10, UC5): repaid before U, the position becomes
// a fresh offer (cycle + 1, expires at U) holding the principal; the next borrower's collateral
// is priced at that moment's price (re-pricing). After U a repayment ends it (edge.spec, EC-07).
import { collateralFor } from "../src/price.js";
import { MIN_COLLATERAL_LOVELACE } from "../src/scenarios.js";
import { chainFor, expect, specTest } from "./fixtures.js";
import { MINUTE, priceControlled, rest, setPrice, waitFor, waitPhase } from "./support.js";
import {
  act,
  actionButton,
  ACTIONS,
  card,
  confirmSheet,
  DONE,
  gotoPosition,
  nav,
  openBorrow,
} from "./ui.js";

const test = specTest("uc5");

test("UC5 SM-R04 @price: repaid before U, reposted at cycle 1, retaken at the new price", async ({
  borrower,
  lender,
  buyer,
}) => {
  test.skip(
    !priceControlled,
    "re-pricing needs the side profile's price keeper (DEMO_PROFILE=side)",
  );
  test.setTimeout(12 * MINUTE);
  const chain = await chainFor("uc5");
  await setPrice(0.45);
  const loan = await chain.loan({
    amountUsdc: 60,
    ratioBps: 30_000,
    termMs: 2 * MINUTE,
    end: "keepLending",
    keepLendingMs: 60 * MINUTE,
  });
  const until = loan.terms.end.kind === "keepLending" ? loan.terms.end.until : 0;
  const atFirst = collateralFor(60_000_000n, 30_000, MIN_COLLATERAL_LOVELACE, {
    num: 450_000_000n,
    den: 1_000n,
  });
  expect(BigInt(loan.collateralLovelace ?? "0")).toBe(atFirst);

  await waitPhase(loan.id, ["repay-window", "grace"], 4 * MINUTE);
  expect(
    // The borrower is told the ADA is back; "Repaid and reposted" is the lender's view (spec 4.1).
    await act(borrower, loan.id, "Borrower side", ACTIONS.repay, { done: DONE.repay }),
  ).toMatch(DONE.repay);
  const reposted = await waitFor(
    loan.id,
    (v) => v?.state === "offer" && v.cycle === 1,
    MINUTE,
    "the repost",
  );
  expect(reposted.phase).toBe("waiting");
  expect(reposted.expiresAt).toBe(until);
  expect(reposted.value.principal).toBe("60000000");
  expect(reposted.outcome).toBe("repaid");

  await nav(lender, "Portfolio");
  await expect(card(lender, loan.id)).toContainText(/Repaid and reposted/);

  // Re-pricing: ADA up to $0.60, so the same offer now needs less ADA.
  await setPrice(0.6);
  await openBorrow(buyer, loan.id);
  await confirmSheet(buyer, /^Borrow/, DONE.borrow);
  const second = await waitFor(
    loan.id,
    (v) => v?.state === "active" && v.cycle === 1,
    MINUTE,
    "the second loan",
  );
  const atSecond = collateralFor(60_000_000n, 30_000, MIN_COLLATERAL_LOVELACE, {
    num: 600_000_000n,
    den: 1_000n,
  });
  expect(BigInt(second.collateralLovelace ?? "0")).toBe(atSecond);
  expect(atSecond).toBeLessThan(atFirst);
  expect(second.holders.borrower).toBe(chain.address("buyer"));
  await setPrice(0.45);
});

test("@full UC5 NP-05 EC-12 fails: the first borrower has no hold on the second loan", async ({
  borrower,
}) => {
  const chain = await chainFor("uc5");
  const loan = await chain.loan({
    amountUsdc: 61,
    termMs: 2 * MINUTE,
    end: "keepLending",
    keepLendingMs: 60 * MINUTE,
  });
  await waitPhase(loan.id, ["repay-window", "grace"], 4 * MINUTE);
  await chain.step(loan.id, "repay", "borrower");
  await waitFor(loan.id, (v) => v?.cycle === 1 && v.state === "offer", MINUTE, "the repost");
  await chain.step(loan.id, "take", "buyer");
  const v = await waitFor(
    loan.id,
    (p) => p?.state === "active" && p.cycle === 1,
    MINUTE,
    "the second loan",
  );
  // The cycle-1 borrower token has a new name: the first borrower holds none of it.
  expect(v.units.borrower).not.toBeNull();
  expect(await chain.holds("borrower", v.units.borrower ?? "")).toBe(false);
  await gotoPosition(borrower, loan.id);
  await expect(actionButton(borrower, "Borrower side", ACTIONS.repay)).toHaveCount(0);
  const mine = await rest.portfolio([chain.address("borrower")]);
  expect(mine.filter((i) => i.positionId === loan.id && i.current)).toEqual([]);
});
