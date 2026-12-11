import { expect, type Page } from "@playwright/test";

export const BACKEND = process.env.DEMO_BACKEND_URL ?? "http://localhost:8787";

/** Connects a devnet demo wallet by its label, disconnecting any other first. */
export async function connect(page: Page, label: string): Promise<void> {
  const connected = page.getByRole("button", { name: /·/ });
  if (await connected.isVisible()) await connected.click();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: `${label} (demo)` }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^${label} ·`) })).toBeVisible();
}

/** Signs the open review and waits until the indexer has the transaction. */
export async function signAndConfirm(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sign in wallet" }).click();
  const done = page.getByText("Done. Your screens are up to date.");
  const failed = page.getByRole("alert");
  await expect(done.or(failed)).toBeVisible({ timeout: 90_000 });
  if (await failed.isVisible()) {
    await failed
      .getByText("Details")
      .click()
      .catch(() => undefined);
    throw new Error(`the transaction failed: ${await failed.innerText()}`);
  }
  await page.getByRole("status").getByRole("button").click();
}

/**
 * Revisits the screen until `button` shows up: a loan's status moves with the clock, not with an
 * event. Navigation stays inside the app, so the wallet stays connected.
 */
export async function waitForButton(
  page: Page,
  screen: string,
  name: string,
  timeoutMs: number,
): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await nav.getByRole("link", { name: "Market" }).click();
    await nav.getByRole("link", { name: screen }).click();
    const button = page.getByRole("button", { name, exact: true }).first();
    const shown = await button.waitFor({ timeout: 3_000 }).then(
      () => true,
      () => false,
    );
    if (shown) return;
    if (Date.now() > deadline) throw new Error(`no "${name}" button after ${String(timeoutMs)} ms`);
    await page.waitForTimeout(5_000);
  }
}

/** A lender puts up an offer through the Lend screen, so every run has one to take. */
export async function offer(
  page: Page,
  lender: string,
  term: string,
  loanSize: string,
): Promise<void> {
  await page.goto("/lend");
  await connect(page, lender);
  await page.getByLabel(/Amount to lend/).fill("100");
  await page.getByRole("button", { name: loanSize }).click();
  await page.getByLabel("Term").selectOption({ label: term });
  await page.getByRole("button", { name: "Create offer" }).click();
  await expect(page.getByRole("dialog", { name: "Offer a loan" })).toBeVisible();
  await signAndConfirm(page);
}

export async function borrow(page: Page, term: string, loanSize: string): Promise<void> {
  await page.goto("/borrow");
  await connect(page, "Borrower");
  await page.getByLabel("Term").selectOption({ label: term });
  await page.getByRole("button", { name: loanSize }).click();
  const submit = page.getByRole("button", { name: "Borrow", exact: true });
  // Enabled once an offer of that term and loan size is on the market.
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole("dialog", { name: "Borrow" })).toBeVisible();
  await signAndConfirm(page);
}
