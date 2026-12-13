// Two tabs, two wallets, one offer, both signing at the same moment (one double-clicking): one
// loan opens, the other tab is told the offer is gone; nothing hangs, nothing throws. Takes a
// real offer from the stack's book (devnet). `just -f demo/Justfile monkey "" 0 race`.
import { expect, test, type Browser, type Page } from "@playwright/test";

import { connect, DONE, ERRORS } from "../e2e/ui.js";
import { corsShim } from "./cors.js";

const WALLETS = (process.env.MONKEY_RACERS ?? "Borrower,Borrower B").split(",");

async function tab(browser: Browser, label: string): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext();
  if (process.env.MONKEY_CORS_SHIM) await corsShim(context, process.env.MONKEY_CORS_SHIM);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page, label);
  return { page, errors };
}

test("EC-03 race: two wallets sign the same offer at once; one loan, one 'taken'", async ({
  browser,
}) => {
  test.setTimeout(6 * 60_000);
  const [a, b] = await Promise.all(WALLETS.map((w) => tab(browser, w)));
  if (!a || !b) throw new Error("two racers needed");
  await a.page.waitForLoadState("networkidle");
  // The smallest offer both can take: the first card with a Review button.
  const id = await a.page
    .locator("[data-position-id]")
    .filter({ has: a.page.getByRole("button", { name: /^Review: borrow/ }) })
    .first()
    .getAttribute("data-position-id");
  test.skip(id === null, "no offer on the book");
  const open = async (page: Page) => {
    await page.goto("/");
    await page
      .locator(`[data-position-id="${id ?? ""}"]`)
      .getByRole("button", { name: /^Review: borrow/ })
      .click();
    const sheet = page.getByRole("dialog", { name: /^Borrow/ });
    const sign = sheet.getByRole("button", { name: /^Borrow / }).last();
    await expect(sign).toBeEnabled({ timeout: 60_000 });
    return { sheet, sign };
  };
  const [sa, sb] = await Promise.all([open(a.page), open(b.page)]);
  await Promise.all([sa.sign.dblclick(), sb.sign.click()]);
  const outcome = async (sheet: typeof sa.sheet) => {
    const done = sheet.getByRole("heading", { name: DONE.borrow });
    const gone = sheet.getByText(ERRORS.gone);
    const other = sheet.getByRole("alert");
    await expect(done.or(gone).or(other).first()).toBeVisible({ timeout: 180_000 });
    if (await done.isVisible()) return "done";
    if (await gone.first().isVisible()) return "gone";
    return `other: ${await other.first().innerText()}`;
  };
  const results = await Promise.all([outcome(sa.sheet), outcome(sb.sheet)]);
  expect(results.sort(), "one loan, the other told it was taken").toEqual(["done", "gone"]);
  expect([...a.errors, ...b.errors]).toEqual([]);
});
