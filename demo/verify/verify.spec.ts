// `just verify`: one pass through the real app on a running devnet stack, with the demo
// wallets, saving a screenshot of every state to demo/verify-artifacts/. It also checks the
// layout rules a stylesheet test cannot see (sizes and overlaps measured in a real browser).
import { randomInt } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

import {
  act,
  card,
  connect,
  DONE,
  fillLend,
  gotoPosition,
  nav,
  openBorrow,
  postButton,
  confirmSheet,
} from "../e2e/ui.js";

const ARTIFACTS = resolve(import.meta.dirname, "..", "verify-artifacts");
const LENDER = process.env.VERIFY_LENDER ?? "Lender A";
const BORROWER = process.env.VERIFY_BORROWER ?? "Borrower";
/** Lender wallets searched, in order, for a defaulted loan to claim. */
const CLAIMERS = (process.env.VERIFY_CLAIMERS ?? "Lender A,Lender B,Lender C").split(",");

let shots = 0;
async function shot(page: Page, name: string): Promise<void> {
  shots += 1;
  const file = `${String(shots).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: resolve(ARTIFACTS, file), fullPage: true });
}

async function open(
  browser: Browser,
  viewport: { width: number; height: number },
  wallet: string | null,
): Promise<Page> {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto("/");
  if (wallet !== null) await connect(page, wallet);
  return page;
}

/** The connected wallet's full address, from the wallet menu. */
async function walletAddress(page: Page): Promise<string> {
  await page
    .getByRole("banner")
    .getByRole("button", { name: /^Wallet / })
    .click();
  const menu = page.getByRole("group", { name: "Wallet" });
  const address = await menu.getByTitle(/^addr/).getAttribute("title");
  await page.keyboard.press("Escape");
  if (address === null) throw new Error("the wallet menu shows no address");
  return address;
}

async function bookIds(page: Page): Promise<Set<string>> {
  await nav(page, "Borrow");
  await page.waitForLoadState("networkidle");
  const ids = await page
    .locator("[data-position-id]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-position-id") ?? ""));
  return new Set(ids);
}

/** A dialog never grows past the window: it is capped and scrolls inside. */
async function expectFitsWindow(page: Page, sheet: Locator): Promise<void> {
  const box = await sheet.boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(box, "the sheet is on screen").not.toBeNull();
  expect(box?.height ?? Infinity).toBeLessThanOrEqual(height);
  const scrolls = await sheet.evaluate((el) => {
    const overflowing = el.scrollHeight > el.clientHeight + 1;
    return !overflowing || ["auto", "scroll"].includes(getComputedStyle(el).overflowY);
  });
  expect(scrolls, "a sheet taller than the window scrolls inside").toBe(true);
}

/** Every label / value row shows on one line. */
async function expectRowsOneLine(scope: Locator): Promise<void> {
  const wrapped = await scope.locator("dt, dd").evaluateAll((els) =>
    els
      .filter((el) => {
        const s = getComputedStyle(el);
        const line = Number.parseFloat(s.lineHeight) || Number.parseFloat(s.fontSize) * 1.6;
        return el.getBoundingClientRect().height > line * 1.5;
      })
      .map((el) => el.textContent),
  );
  expect(wrapped, "label / value rows that wrapped").toEqual([]);
}

/** The success moment: the ribbon stays in its band, never under the title. */
async function expectConfirmMoment(sheet: Locator): Promise<void> {
  const mark = sheet.locator(".yl-confirm-mark");
  const title = sheet.locator(".yl-confirm-title");
  await expect(title).toBeVisible();
  const [m, t] = await Promise.all([mark.boundingBox(), title.boundingBox()]);
  expect(m && t ? m.y + m.height : Infinity).toBeLessThanOrEqual((t?.y ?? 0) + 1);
  expect(await mark.evaluate((el) => getComputedStyle(el).overflow)).toBe("hidden");
}

test("verify: the app on a running devnet, end to end", async ({ browser }) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  const lender = await open(browser, { width: 1280, height: 860 }, LENDER);
  // A short window, so a sheet has to fit and scroll.
  const borrower = await open(browser, { width: 1280, height: 600 }, BORROWER);
  const phone = await open(browser, { width: 390, height: 844 }, null);

  await test.step("home on a phone: the light header", async () => {
    const header = phone.getByRole("banner");
    await expect(header.getByTitle(/network YieldLoan runs on|get test funds/)).toBeVisible();
    const more = header.getByRole("button", { name: "More" });
    await expect(more).toBeVisible();
    expect(await more.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      "rgba(0, 0, 0, 0)",
    );
    await shot(phone, "home-phone");
  });

  await test.step("faucet: test tUSDC for the lender", async () => {
    await lender.getByRole("button", { name: /^Test funds on / }).click();
    const pop = lender.getByRole("dialog", { name: "Test funds" });
    const row = pop.getByRole("listitem").filter({ hasText: /tUSDC/ });
    const get = row.getByRole("button", { name: /^(Get|Retry)$/ });
    if (await get.isEnabled()) await get.click();
    await expect(row.getByText(/Sent ✓|Cooling down/)).toBeVisible({ timeout: 120_000 });
    await shot(lender, "faucet");
    await lender.keyboard.press("Escape");
  });

  const before = await bookIds(borrower);
  const amount = 10 + randomInt(50);

  await test.step("lend: post an offer with a fixed repayment address", async () => {
    const payTo = await walletAddress(lender);
    await fillLend(lender, {
      amount,
      termDays: 30,
      ratioPct: 300,
      end: "Pay back",
      proceedsTo: payTo,
    });
    await shot(lender, "lend-form");
    await postButton(lender).click();
    const sheet = lender.getByRole("dialog", { name: /^Post offer/ });
    await expect(sheet).toBeVisible();
    await shot(lender, "post-sheet");
    await sheet
      .getByRole("button", { name: /^Post offer/ })
      .last()
      .click();
    await expect(sheet.getByRole("heading", { name: DONE.post })).toBeVisible({
      timeout: 180_000,
    });
    await expectConfirmMoment(sheet);
    await shot(lender, "posted");
    await sheet
      .getByRole("button", { name: /^Close/ })
      .first()
      .click();
  });

  await test.step("borrow: take the offer just posted", async () => {
    let id: string | undefined;
    await expect(async () => {
      const now = await bookIds(borrower);
      for (const candidate of now) {
        if (before.has(candidate)) continue;
        const text = await card(borrower, candidate).first().innerText();
        if (new RegExp(`\\b${String(amount)}\\b`).test(text)) id = candidate;
      }
      expect(id, `a new ${String(amount)} tUSDC offer in the book`).toBeDefined();
    }).toPass({ timeout: 120_000, intervals: [3_000] });
    if (id === undefined) return;
    await shot(borrower, "book");
    const sheet = await openBorrow(borrower, id);
    await expectFitsWindow(borrower, sheet);
    await expectRowsOneLine(sheet);
    await shot(borrower, "borrow-sheet");
    await confirmSheet(borrower, "Borrow", DONE.borrow);
    await gotoPosition(borrower, id);
    await shot(borrower, "loan");
  });

  await test.step("claim a defaulted loan, if any lender has one", async () => {
    for (const who of CLAIMERS) {
      await connect(lender, who.trim());
      await nav(lender, "Portfolio");
      await lender.waitForLoadState("networkidle");
      const link = lender.getByRole("link", { name: /^Claim the ADA/ }).first();
      if ((await link.count()) === 0) continue;
      const id = (await link.getAttribute("href"))?.split("/").pop();
      if (id === undefined) continue;
      await shot(lender, "claimable");
      await act(lender, id, "Lender side", "Claim", { done: DONE.claim });
      await gotoPosition(lender, id);
      await shot(lender, "claimed");
      return;
    }
    test.info().annotations.push({ type: "skipped", description: "no defaulted loan to claim" });
  });

  await test.step("a malformed position link", async () => {
    await phone.goto("/positions/not-a-position");
    await expect(phone.getByRole("heading", { level: 1, name: "No such position." })).toBeVisible();
    await shot(phone, "bad-link");
  });

  await test.step("dark mode, and the background reaches the bottom", async () => {
    await phone.goto("/");
    await phone.getByRole("banner").getByRole("button", { name: "More" }).click();
    await phone.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
    await expect(phone.locator("html")).toHaveAttribute("data-theme", "dark");
    const page = await phone.evaluate(() => ({
      htmlImage: getComputedStyle(document.documentElement).backgroundImage,
      bodyColor: getComputedStyle(document.body).backgroundColor,
      bodyHeight: document.body.getBoundingClientRect().height,
      window: window.innerHeight,
    }));
    expect(page.htmlImage).toMatch(/radial-gradient/);
    expect(page.bodyColor).toBe("rgba(0, 0, 0, 0)");
    expect(page.bodyHeight).toBeGreaterThanOrEqual(page.window);
    await shot(phone, "dark");
  });
});
