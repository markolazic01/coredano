// QUALITY.md, Tests: an axe accessibility scan of every screen, on the live demo.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENS = [
  ["How it works", "/"],
  ["Borrow", "/borrow"],
  ["My loans", "/loans"],
  ["Lend", "/lend"],
  ["Market", "/market"],
  ["Crash test", "/crash-test"],
  ["Earn", "/earn"],
] as const;

for (const [name, path] of SCREENS) {
  test(`${name} has no axe violations`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`)).toEqual([]);
  });
}
