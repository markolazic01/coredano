import { expect, type Locator, type Page } from "@playwright/test";

export const BACKEND = process.env.DEMO_BACKEND_URL ?? "http://localhost:8787";

/** Connects a devnet demo wallet by its label, disconnecting any other first. */
export async function connect(page: Page, label: string): Promise<void> {
  const header = page.getByRole("banner");
  const chip = header.getByRole("button", { name: /^Wallet / });
  const connectButton = header.getByRole("button", { name: "Connect wallet" });
  // After a reload the app silently reconnects the last wallet (TX-5): let that settle first.
  await page.waitForLoadState("networkidle");
  await expect(header.getByRole("button", { name: "Reconnecting…" })).toBeHidden();
  await expect(chip.or(connectButton)).toBeVisible();
  if (await chip.isVisible()) {
    if (await header.getByRole("button", { name: new RegExp(`^Wallet ${label}`) }).isVisible()) {
      return;
    }
    await chip.click();
    await page
      .getByRole("group", { name: "Wallet" })
      .getByRole("button", { name: "Disconnect" })
      .click();
  }
  await connectButton.click();
  await page
    .getByRole("dialog", { name: "Connect a wallet" })
    .getByRole("button", { name: `${label} (demo)` })
    .click();
  await expect(header.getByRole("button", { name: new RegExp(`^Wallet ${label}`) })).toBeVisible();
}

const DONE = /^Done! |^Offer live\.|^Repaid\.|^Claimed\.|^Offer withdrawn\./;
const FAILED =
  /didn't go through|filled this offer first|already closed|declined in your wallet|couldn't confirm/;

/**
 * Signs the open sheet with its main button and waits until the indexer has the transaction:
 * the sheet only says done once the position shows the change (TX-4).
 */
export async function signAndConfirm(page: Page, title: string | RegExp): Promise<void> {
  const sheet = page.getByRole("dialog", { name: title });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: title, exact: true }).click();
  const done = sheet.getByRole("heading", { name: DONE });
  const failed = sheet.getByRole("alert").or(sheet.getByText(FAILED));
  await expect(done.or(failed).first()).toBeVisible({ timeout: 120_000 });
  if (!(await done.isVisible())) {
    throw new Error(`the transaction failed: ${await sheet.innerText()}`);
  }
  await sheet.getByRole("button", { name: /^Close / }).click();
  await expect(sheet).toBeHidden();
}

/**
 * Revisits Portfolio until the card that mentions `card` shows its `button`: a loan's phase moves
 * with the clock. Navigation stays inside the app, so the wallet stays connected.
 */
export async function waitForButton(
  page: Page,
  card: string,
  name: RegExp,
  timeoutMs: number,
): Promise<Locator> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await nav.getByRole("link", { name: "Borrow" }).click();
    await nav.getByRole("link", { name: "Portfolio" }).click();
    const button = page
      .getByRole("main")
      .getByRole("article")
      .filter({ hasText: card })
      .getByRole("button", { name });
    const shown = await button.waitFor({ timeout: 3_000 }).then(
      () => true,
      () => false,
    );
    if (shown) return button;
    if (Date.now() > deadline) {
      throw new Error(`no ${String(name)} button for "${card}" after ${String(timeoutMs)} ms`);
    }
    await page.waitForTimeout(5_000);
  }
}

/** A whole tUSDC amount in [min, min + 30) that this run alone uses, so cards can be told apart. */
export const uniqueAmount = (min: number): string => String(min + Math.floor(Math.random() * 30));

/** A lender posts an offer with a demo term through the Lend screen. */
export async function offer(
  page: Page,
  lender: string,
  amount: string,
  term: string,
  loanSize: string,
): Promise<void> {
  await page.goto("/lend");
  await connect(page, lender);
  const form = page.getByRole("form", { name: "New offer" });
  await form.getByRole("textbox", { name: "1 · Amount" }).fill(amount);
  const demoTerms = form.getByRole("switch", { name: "Demo terms" });
  if ((await demoTerms.getAttribute("aria-checked")) !== "true") await demoTerms.click();
  await form.getByRole("radio", { name: term, exact: true }).click();
  await form.getByRole("radio", { name: loanSize, exact: true }).click();
  const title = `Post offer · ${amount} tUSDC`;
  await page.getByRole("button", { name: title }).click();
  await signAndConfirm(page, title);
}

/** The borrower fills that offer from the Borrow screen's book. */
export async function borrow(page: Page, amount: string, termWords: string): Promise<void> {
  await page.goto("/");
  await connect(page, "Borrower");
  const row = page
    .getByRole("region", { name: "All offers" })
    .getByRole("button", { name: `Borrow ${amount} tUSDC for ${termWords}` })
    .first();
  await expect(row).toBeEnabled({ timeout: 60_000 });
  await row.click();
  await signAndConfirm(page, `Borrow ${amount} tUSDC`);
}
