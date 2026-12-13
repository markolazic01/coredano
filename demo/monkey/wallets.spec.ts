// Wallet switches leave nothing behind: after switching from wallet X to Y on a page, the page
// shows what a fresh load with Y shows (header chip, "your side" panels, offered actions,
// portfolio positions, Lend balance line). Run with the monkey: `just -f demo/Justfile monkey`.
import { expect, test, type Browser, type Page } from "@playwright/test";

import { connect } from "../e2e/ui.js";
import { corsShim } from "./cors.js";

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const FROM = process.env.MONKEY_FROM ?? "Lender A";
const TO = (process.env.MONKEY_TO ?? "Borrower,Lender B").split(",");

async function fresh(browser: Browser, label: string): Promise<Page> {
  const context = await browser.newContext();
  if (process.env.MONKEY_CORS_SHIM) await corsShim(context, process.env.MONKEY_CORS_SHIM);
  const page = await context.newPage();
  await page.goto("/");
  await connect(page, label);
  return page;
}

/** What must follow the wallet; leaves out clocks and prices, which move between two loads. */
async function view(page: Page): Promise<string[]> {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1_500);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  const chip = page.getByRole("banner").getByRole("button", { name: /^Wallet / });
  const name =
    (await chip.count()) > 0
      ? ((await chip.first().getAttribute("aria-label")) ?? (await chip.first().innerText()))
      : "none";
  const body = await page.evaluate(() => {
    const visible = (el: Element) => el.getClientRects().length > 0;
    const regions = Array.from(
      document.querySelectorAll("main [role=region], main section[aria-label]"),
    )
      .filter(visible)
      .map((el) => `region:${el.getAttribute("aria-label") ?? ""}`);
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("main button"))
      .filter(visible)
      .map(
        (b) =>
          `button:${(b.getAttribute("aria-label") ?? b.textContent).replace(/[\d,.]+/g, "#").trim()}:${b.disabled ? "off" : "on"}`,
      );
    const ids = Array.from(document.querySelectorAll("[data-position-id]"))
      .map((el) => `pos:${el.getAttribute("data-position-id") ?? ""}`)
      .sort();
    return [...regions, ...buttons, ...ids];
  });
  return [`chip:${name.split(":")[0] ?? ""}`, ...body];
}

async function portfolio(page: Page): Promise<string[]> {
  await page.goto("/portfolio");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1_500);
  return page
    .locator("[data-position-id]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-position-id") ?? ""));
}

for (const to of TO) {
  test(`switching ${FROM} -> ${to} leaves no state from ${FROM}`, async ({ browser }) => {
    test.setTimeout(5 * 60_000);
    const page = await fresh(browser, FROM);
    const reference = await fresh(browser, to);
    // A loan both wallets hold a side of first: the "your side" panels must swap.
    const mine = await portfolio(page);
    const theirs = new Set(await portfolio(reference));
    const shared = mine.filter((id) => theirs.has(id));
    const positions = [...shared.slice(0, 2), ...mine.filter((id) => !theirs.has(id)).slice(0, 1)];
    const paths = ["/", "/lend", "/portfolio", ...positions.map((id) => `/positions/${id}`)];
    for (const path of paths) {
      await page.goto(path);
      await connect(page, FROM);
      await view(page);
      await connect(page, to);
      const switched = await view(page);
      await reference.goto(path);
      const loaded = await view(reference);
      if (process.env.MONKEY_DEBUG) say(`${path} ${switched.slice(0, 12).join(" | ")}`);
      expect(switched, `${path}: after ${FROM} -> ${to} = a fresh load as ${to}`).toEqual(loaded);
    }
  });
}

test("a sheet open when the wallet changes: reload restores the new wallet, no sheet, no error", async ({
  browser,
}) => {
  const page = await fresh(browser, FROM);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1_500);
  const borrow = page.getByRole("button", { name: /^Review: borrow/ });
  if ((await borrow.count()) === 0) test.skip(true, "no offer on the book");
  await borrow.first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // The demo wallet's account switch: the stored choice changes and the tab reloads.
  const id = await page.evaluate(() => localStorage.getItem("yieldloan.wallet"));
  await page.evaluate((cur) => {
    localStorage.setItem("yieldloan.wallet", cur === "demo-0" ? "demo-1" : "demo-0");
  }, id);
  await page.reload();
  await expect(page.getByRole("banner").getByRole("button", { name: /^Wallet / })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});
