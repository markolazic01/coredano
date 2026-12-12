// Every screen and state of spec/v1.md section 7, against the mocked API:
// a full-page screenshot into docs/screenshots/v1/ and an axe check in a real
// browser (colour contrast included, which jsdom cannot compute).
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { fixtureId } from "../src/lib/api/mocks/ids";

const require = createRequire(import.meta.url);
const AXE = require.resolve("axe-core/axe.min.js");
const DIR = "docs/screenshots/v1";

async function axe(page: Page): Promise<void> {
  await page.addScriptTag({ path: AXE });
  const violations = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: {
        run: (
          n: Document,
          o: object,
        ) => Promise<{
          violations: { id: string; nodes: { target: string[] }[] }[];
        }>;
      };
    };
    const r = await w.axe.run(document, { resultTypes: ["violations"] });
    return r.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    );
  });
  expect(violations).toEqual([]);
}

async function shot(
  page: Page,
  name: string,
  opts: { fullPage?: boolean } = {},
): Promise<void> {
  await page.waitForLoadState("networkidle");
  // Skeletons show after 150 ms; let every list settle.
  await page.waitForTimeout(400);
  await axe(page);
  await page.screenshot({
    path: `${DIR}/${name}.png`,
    fullPage: opts.fullPage ?? true,
  });
}

/** The Mock wallet reconnects silently on load (TX-5). */
async function withWallet(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("yieldloan.wallet", "mock");
    localStorage.setItem("yieldloan.seen", "1");
  });
}

test.describe("no wallet", () => {
  test("borrow, first visit", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Offers" })).toBeVisible();
    await shot(page, "borrow-first-visit");
  });
  test("portfolio asks to connect", async ({ page }) => {
    await page.goto("/portfolio");
    await expect(page.getByText("Connect your wallet to see")).toBeVisible();
    await shot(page, "portfolio-no-wallet");
  });
  test("position as a passer-by", async ({ page }) => {
    await page.goto(`/positions/${fixtureId("book-safe")}`);
    await expect(
      page.getByRole("region", { name: "What you can do" }),
    ).toBeVisible();
    await shot(page, "position-offer-anyone");
  });
  test("closed position", async ({ page }) => {
    await page.goto(`/positions/${fixtureId("closed")}`);
    await expect(page.getByText("Offer cancelled").first()).toBeVisible();
    await shot(page, "position-closed");
  });
  test("unknown position", async ({ page }) => {
    await page.goto(`/positions/${"ab".repeat(28)}`);
    await expect(page.getByText("No such position yet.")).toBeVisible();
    await shot(page, "position-not-found");
  });
  test("how it works", async ({ page }) => {
    await page.goto("/lend");
    await page.getByRole("button", { name: "How it works" }).click();
    await expect(
      page.getByRole("dialog", { name: "How it works" }),
    ).toBeVisible();
    await shot(page, "how-it-works", { fullPage: false });
  });
});

test.describe("with the Mock wallet", () => {
  test.beforeEach(async ({ page }) => {
    await withWallet(page);
  });

  test("borrow", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("max-borrow")).toBeVisible();
    await shot(page, "borrow");
  });

  test("borrow, filtered to 180 days", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("radiogroup", { name: "Term" })
      .getByRole("radio", { name: "180 d" })
      .click();
    await shot(page, "borrow-filter-180");
  });

  test("borrow, ADA price history", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: /^ADA price .*Open price history$/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "ADA price" });
    await expect(
      sheet.getByRole("radiogroup", { name: "Range" }),
    ).toBeVisible();
    await shot(page, "borrow-price", { fullPage: false });
  });

  test("borrow, pre-sign summary", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Review: borrow 500 tUSDC for 90 days" })
      .click();
    const sheet = page.getByRole("dialog");
    await expect(
      sheet.getByText("Miss the window and the ADA goes to the lender."),
    ).toBeVisible();
    await shot(page, "borrow-review", { fullPage: false });
    // An info tip open, keyboard-reached: the explanation behind a row.
    await sheet.getByRole("button", { name: "About Liquidation" }).focus();
    await expect(sheet.getByRole("tooltip")).toBeVisible();
    await shot(page, "borrow-review-tip", { fullPage: false });
    await sheet.getByRole("button", { name: /^Borrow / }).click();
    await expect(sheet.getByText(/Loan open\./)).toBeVisible({
      timeout: 20_000,
    });
    await shot(page, "borrow-done", { fullPage: false });
  });

  test("lend", async ({ page }) => {
    await page.goto("/lend");
    await expect(page.getByTestId("risk-line")).toBeVisible();
    await shot(page, "lend");
    await page.getByRole("button", { name: "About Risk" }).hover();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await shot(page, "lend-risk-tip", { fullPage: false });
  });

  test("lend, keep lending and advanced", async ({ page }) => {
    await page.goto("/lend");
    await page.getByRole("radio", { name: "Keep lending" }).click();
    await page
      .getByLabel("Keep lending until", { exact: true })
      .fill("2027-06-30");
    await page.getByText("Advanced · payouts").click();
    await page
      .getByRole("combobox", { name: "Rewards go to" })
      .selectOption("A fixed address");
    await page.getByLabel("Send rewards to").fill("addr_test1nope");
    await shot(page, "lend-keep-lending-advanced");
  });

  test("lend, amount error", async ({ page }) => {
    await page.goto("/lend");
    await page.getByRole("textbox", { name: "Amount" }).fill("0.5");
    await expect(page.getByRole("alert")).toHaveText(/^Minimum is /);
    await expect(page.getByTestId("post-offer")).toBeDisabled();
    await shot(page, "lend-amount-error");
  });

  test("lend, review and post", async ({ page }) => {
    await page.goto("/lend");
    await page.getByRole("radio", { name: "180 days" }).click();
    await page.getByRole("radio", { name: "250%" }).click();
    await page.getByRole("radio", { name: "Auto-renew" }).click();
    await page.getByRole("button", { name: /^Post offer/ }).click();
    await shot(page, "lend-review", { fullPage: false });
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Post offer/ })
      .click();
    await expect(
      page.getByText("Offer live. Waiting for a borrower.").first(),
    ).toBeVisible({ timeout: 20_000 });
    await shot(page, "lend-done", { fullPage: false });
  });

  test("portfolio, both sides", async ({ page }) => {
    await page.goto("/portfolio");
    await expect(
      page.getByRole("region", { name: /^Needs you/ }),
    ).toBeVisible();
    await shot(page, "portfolio");
  });

  for (const key of [
    "lender-waiting",
    "lender-expired",
    "lender-reposted",
    "lender-running",
    "lender-lent",
    "lender-grace",
    "lender-claimable",
    "lender-proceeds",
    "lender-collateral",
    "lender-paid-out",
    "borrower-window",
    "borrower-soon",
    "borrower-lent",
    "borrower-grace",
    "borrower-claimable",
    "borrower-running",
    "borrower-noticed",
    "borrower-defaulted",
  ] as const) {
    test(`position ${key}`, async ({ page }) => {
      await page.goto(`/positions/${fixtureId(key)}`);
      await expect(
        page.getByRole("region", { name: "Position" }),
      ).toBeVisible();
      await page.waitForLoadState("networkidle");
      await shot(page, `position-${key}`);
    });
  }

  test("position forms: payouts, transfer", async ({ page }) => {
    await page.goto(`/positions/${fixtureId("lender-lent")}`);
    const panel = page.getByRole("region", { name: "Your lender side" });
    await panel.getByRole("button", { name: "Change payouts" }).click();
    await shot(page, "position-form-payouts", { fullPage: false });
    // the forms open in a sheet: close it before the next one
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: "Transfer" }).click();
    await panel
      .getByPlaceholder("addr_test1…")
      .fill(`addr_test1qz${"payee".padEnd(101, "q")}`);
    await shot(page, "position-form-transfer", { fullPage: false });
    await panel.getByRole("button", { name: "Review transfer" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await shot(page, "position-transfer-review", { fullPage: false });
  });

  test("repay flow", async ({ page }) => {
    await page.goto(`/positions/${fixtureId("borrower-window")}`);
    await page
      .getByRole("region", { name: "Your borrower side" })
      .getByRole("button", { name: /^Repay/ })
      .click();
    await shot(page, "repay-review", { fullPage: false });
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Repay/ })
      .click();
    await expect(page.getByText(/^Check your wallet:/).first()).toBeVisible();
    await shot(page, "repay-signing", { fullPage: false });
  });

  test("mobile borrow and portfolio", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await shot(page, "mobile-borrow");
    await page.goto("/portfolio");
    await shot(page, "mobile-portfolio");
    await page.goto(`/positions/${fixtureId("borrower-window")}`);
    await shot(page, "mobile-position-borrower-window");
  });
});
