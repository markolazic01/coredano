// QUALITY.md, Tests: an axe accessibility scan of every screen of the live demo, including a
// position page in each state the seeding holds (src/scenarios.ts), and the not-found page.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { rest } from "./support.js";

async function scan(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`)).toEqual([]);
}

const SCREENS = [
  ["Borrow", "/"],
  ["Lend", "/lend"],
  ["Portfolio", "/portfolio"],
  ["Not found", "/no-such-page"],
] as const;

for (const [name, path] of SCREENS) {
  test(`${name} has no axe violations`, async ({ page }) => {
    await scan(page, path);
  });
}

test("@full a position page in every state has no axe violations", async ({ page }) => {
  const all = await rest.positions();
  const byState = new Map<string, string>();
  for (const v of all)
    if (!byState.has(`${v.state}/${v.phase}`)) byState.set(`${v.state}/${v.phase}`, v.id);
  expect(byState.size).toBeGreaterThan(0);
  for (const [state, id] of byState) {
    await test.step(state, async () => {
      await scan(page, `/positions/${id}`);
    });
  }
});
