// The e2e UI contract: every role, accessible name and piece of copy the specs rely on is
// here, nowhere else. The copy is spec/v1.md (sections 7 and 10) and INTERFACES.md 3.5; the
// roles are the stage 1 app's (header wallet chip, sheets as dialogs). The frontend stream
// gets this list as an interface request (docs/v1/status/demo.md), so one file changes if
// the app names something differently.
import { expect, type Browser, type Locator, type Page } from "@playwright/test";

/**
 * The position page's panels (frontend screens/Position.tsx): the viewer's own side, or what
 * anyone may do (take, a custom-payout claim or withdrawal).
 */
export type Side = "Lender side" | "Borrower side" | "Anyone";
const REGION: Record<Side, string | RegExp> = {
  "Lender side": "Your lender side",
  "Borrower side": "Your borrower side",
  Anyone: /^(Anyone can|What you can do)$/,
};

/** Sheet titles = the button that opens them = the sheet's confirm button. */
export const ACTIONS = {
  post: "Post offer",
  borrow: "Borrow",
  repay: "Repay",
  claim: "Claim",
  close: "Close position",
  notice: "Give notice",
  payouts: "Change payouts",
  withdraw: "Withdraw rewards",
  transfer: "Transfer",
} as const;
export type ActionName = (typeof ACTIONS)[keyof typeof ACTIONS];

/** The buttons on the position page and in the Lend form (frontend lib/position.ts ACTION_LABEL). */
const BUTTON: Record<ActionName, RegExp> = {
  "Post offer": /^Post offer/,
  Borrow: /^Borrow/,
  Repay: /^Repay/,
  Claim: /^Claim/,
  "Close position": /^Close( offer)?$/,
  "Give notice": /^Give notice$/,
  "Change payouts": /^Change payouts$/,
  "Withdraw rewards": /^Withdraw rewards$/,
  Transfer: /^Transfer$/,
};

/** Each action's sheet: its title, which is also its sign button (frontend lib/tx/summary.ts). */
export const SHEET: Record<ActionName, RegExp> = {
  "Post offer": /^Post offer/,
  Borrow: /^Borrow /,
  Repay: /^Repay /,
  Claim: /^Claim /,
  "Close position": /^Close (offer|position)$/,
  "Give notice": /^Give notice$/,
  "Change payouts": /^Change payouts$/,
  "Withdraw rewards": /^Withdraw /,
  Transfer: /^Transfer the (lender|borrower) token$/,
};

/** Actions whose button opens a small form on the page first; the form's name (NEEDS_FORM). */
const FORM: Partial<Record<ActionName, string>> = {
  "Change payouts": "Change payouts",
  Transfer: "Transfer",
};

const sheetTitle = (title: string | RegExp): string | RegExp =>
  typeof title === "string" && title in SHEET ? SHEET[title as ActionName] : title;

/** Success headings inside a sheet (spec section 10 copy). */
export const DONE = {
  post: /^Offer live\. Waiting for a borrower\./,
  borrow: /^Loan open\./,
  repay: /^Repaid\./,
  reposted: /^Repaid and reposted\. Waiting for the next borrower\./,
  claim: /^Claimed\./,
  close: /^Closed\./,
  notice: /^Notice given\./,
  withdraw: /^Rewards withdrawn\./,
  payouts: /^Payouts changed\./,
  transfer: /^Token sent\./,
  done: /^Done\./,
} as const;
const ANY_DONE = new RegExp(
  Object.values(DONE)
    .map((r) => r.source)
    .join("|"),
);

/** Error copy of INTERFACES.md section 3.5 the specs expect. */
export const ERRORS = {
  priceStale: /(The price is being updated|Price updating)\. Try again in a minute\./,
  gone: /Someone else took this offer\.|This offer was taken by someone else\. Refresh/,
  expired: /(This o|O)ffer expired/,
  tooEarly: /Repayment opens on /,
  tooLate: /Repayment closed; the lender may claim\./,
  claimFrom: /You can claim on /,
  // The Lend amount field's one-line error (frontend lib/amountInput.ts amountMessage).
  notEnough: /^More than your wallet \([\d,.]+ tUSDC\)$/,
  belowMin: /^Minimum is [\d,.]+ tUSDC$/,
  badTerms: /outside the allowed range/,
} as const;

/** Phase and notice copy on cards and the position page (spec 7, INTERFACES.md 5). */
export const COPY = {
  waiting: /Waiting for a borrower/,
  renews: /^Renews on/,
  windowOpen: /Repayment window open/,
  defaulted: /Defaulted/,
  reposted: /Repaid and reposted/,
  noticeGiven: /Notice given/,
  customPayouts: /[Kk]eeps? paying the old address/,
  permanent: /permanent/,
  publishedPrice: /[Pp]ublished by the protocol/,
  /**
   * The pre-sign rows, label then value (owner decision, 12 Dec: a few label / value rows,
   * explanations in info tips), and the one warning line.
   */
  summary: [
    ["You lock", /^[\d,.]+ ADA$/],
    ["You get", /^[\d,.]+ tUSDC$/],
    ["You repay", /^[\d,.]+ tUSDC$/],
    ["Repay window", /\d/],
    ["Interest", /^None$/],
    ["Liquidation", /^None$/],
  ],
  missWindow: /^Miss the window and the ADA goes to the lender\.$/,
} as const;

/** A page for one demo wallet in its own browser context (two sides = two contexts). */
export async function pageFor(browser: Browser, baseURL: string, label: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/");
  await connect(page, label);
  return page;
}

/** The wallet chip's accessible name for one label, and for no longer label (QA-6). */
export const walletChipName = (label: string): RegExp =>
  new RegExp(`^Wallet ${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[:,]|$)`);

/** Connects a demo wallet by its label, disconnecting any other first (stage 1 contract). */
export async function connect(page: Page, label: string): Promise<void> {
  const header = page.getByRole("banner");
  const chip = header.getByRole("button", { name: /^Wallet / });
  // QA-6: the exact label, so "Lender A" never matches "Lender A2" or a longer label. The chip's
  // name goes on with ":" and the balances, or ", needs attention: ..." (WalletButton).
  const mine = header.getByRole("button", { name: walletChipName(label) });
  const connectButton = header.getByRole("button", { name: "Connect wallet" });
  await page.waitForLoadState("networkidle");
  await expect(chip.or(connectButton)).toBeVisible();
  if (await chip.isVisible()) {
    if (await mine.isVisible()) return;
    await chip.click();
    await page
      .getByRole("group", { name: "Wallet" })
      .getByRole("button", { name: "Disconnect" })
      .click();
  }
  await connectButton.click();
  await page
    .getByRole("dialog", { name: "Connect a wallet" })
    .getByRole("button", { name: `${label} (demo)`, exact: true })
    .click();
  await expect(mine).toBeVisible();
}

export async function nav(page: Page, to: "Borrow" | "Lend" | "Portfolio"): Promise<void> {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: to }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Any card or row that shows a position carries `data-position-id` (the one test hook). */
export const card = (page: Page, id: string): Locator => page.locator(`[data-position-id="${id}"]`);

export async function gotoPosition(page: Page, id: string): Promise<void> {
  await page.goto(`/positions/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

export const side = (page: Page, s: Side): Locator => page.getByRole("region", { name: REGION[s] });

export const actionButton = (page: Page, s: Side, name: ActionName): Locator =>
  side(page, s).getByRole("button", { name: BUTTON[name] });

/** The action is not offered to this wallet: no button, or a disabled one. */
export async function expectNoAction(page: Page, s: Side, name: ActionName): Promise<void> {
  const button = actionButton(page, s, name);
  if ((await button.count()) === 0) return;
  await expect(button).toBeDisabled();
}

/**
 * Signs the open sheet with its sign button (named like the sheet) and waits for the done
 * heading; throws the sheet's text when it ends in an error (role alert) or another ending.
 * `title` is an action name (see SHEET) or the sheet's own title.
 */
export async function confirmSheet(
  page: Page,
  title: string | RegExp,
  done: RegExp = ANY_DONE,
): Promise<string> {
  const name = sheetTitle(title);
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  const sign = sheet.getByRole("button", { name }).last();
  await expect(sign).toBeEnabled({ timeout: 60_000 });
  await sign.click();
  const ok = sheet.getByRole("heading", { name: done });
  const failed = sheet
    .getByRole("alert")
    .or(sheet.getByRole("button", { name: /^(Try again|Back to offers)$/ }));
  await expect(ok.or(failed).first()).toBeVisible({ timeout: 180_000 });
  if (!(await ok.isVisible())) {
    // Open the raw error behind "Details" so the failure says what the chain or SDK said.
    const details = sheet.getByText("Details", { exact: true });
    if ((await details.count()) > 0) await details.last().click();
    throw new Error(`the transaction failed: ${await sheet.innerText()}`);
  }
  const text = await ok.innerText();
  await sheet
    .getByRole("button", { name: /^Close/ })
    .first()
    .click();
  await expect(sheet).toBeHidden();
  return text;
}

/** Signs the open sheet and expects it to end with `error` (the chain or the SDK refused). */
export async function confirmSheetFails(
  page: Page,
  title: string | RegExp,
  error: RegExp,
): Promise<void> {
  const name = sheetTitle(title);
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  const sign = sheet.getByRole("button", { name }).last();
  // A refusal the app knows before signing shows next to a disabled sign button.
  if (await sign.isEnabled()) await sign.click();
  await expect(sheet.getByText(error).first()).toBeVisible({ timeout: 120_000 });
  // Close it, so the next step starts from the page and not under the sheet's scrim.
  await sheet
    .getByRole("button", { name: /^Close/ })
    .first()
    .click();
  await expect(sheet).toBeHidden();
}

/**
 * Runs one action from the position page: its button, then its small form when it has one
 * (`fill` gets the form, then Review), else `fill` gets the sheet; sign and wait for done.
 */
export async function act(
  page: Page,
  id: string,
  s: Side,
  name: ActionName,
  opts: { fill?: (where: Locator) => Promise<void>; done?: RegExp } = {},
): Promise<string> {
  await gotoPosition(page, id);
  const button = actionButton(page, s, name);
  await expect(button).toBeEnabled();
  await button.click();
  const formName = FORM[name];
  if (formName !== undefined) {
    const form = side(page, s).getByRole("form", { name: formName });
    await expect(form).toBeVisible();
    if (opts.fill !== undefined) await opts.fill(form);
    await form.getByRole("button", { name: /^Review/ }).click();
  }
  const sheet = page.getByRole("dialog", { name: SHEET[name] });
  await expect(sheet).toBeVisible();
  if (formName === undefined && opts.fill !== undefined) await opts.fill(sheet);
  return confirmSheet(page, SHEET[name], opts.done);
}

export interface LendForm {
  amount: number;
  termDays: 30 | 90 | 180;
  ratioPct: 250 | 300 | 400;
  /** The three compact end-of-term choices (owner decision, 12 Dec). */
  end: "Pay back" | "Keep lending" | "Auto-renew";
  /** For "Keep lending": how many network days from now (devnet: minutes). */
  untilDays?: number;
  rewardsTo?: string;
  proceedsTo?: string;
}

/** The hint under the end-of-term choices (frontend Lend.tsx endHint). */
const END_HINT: Record<LendForm["end"], RegExp> = {
  "Pay back": /^The borrower repays and the loan ends\.$/,
  "Keep lending": /^Repayments go back on offer until /,
  "Auto-renew": /^Renews each term until either side gives notice\.$/,
};

/** The Lend screen's summary next to the form: the risk line, the refusals and "Post offer". */
export const offerPanel = (page: Page): Locator => page.getByRole("region", { name: "Your offer" });

/** The summary's one button: "Post offer", or, disabled, why not ("Not enough tUSDC"). */
export const postButton = (page: Page): Locator => offerPanel(page).getByTestId("post-offer");

/** The value of a label / value row (frontend components/ui.tsx Facts: dt, then dd). */
export const fact = (scope: Locator, label: string): Locator =>
  scope
    .locator("dt")
    .filter({ hasText: new RegExp(`^${label}`) })
    .locator("xpath=following-sibling::dd[1]");

/** The info tip (i) after a label: a button "About <label>" whose description is the tip. */
export const tip = (scope: Locator, label: string): Locator =>
  scope.getByRole("button", { name: `About ${label}`, exact: true });

/** Fills the Lend form (spec section 7, Lend) without posting; returns the form. */
export async function fillLend(page: Page, f: LendForm): Promise<Locator> {
  await nav(page, "Lend");
  const form = page.getByRole("form", { name: "New offer" });
  await form.getByRole("textbox", { name: "Amount" }).fill(String(f.amount));
  await form
    .getByRole("radiogroup", { name: "Term" })
    .getByRole("radio", { name: `${String(f.termDays)} days` })
    .check();
  await form
    .getByRole("radiogroup", { name: "Collateral" })
    .getByRole("radio", { name: `${String(f.ratioPct)}%` })
    .check();
  const end = form.getByRole("radiogroup", { name: "At the end of the term" });
  await end.getByRole("radio", { name: f.end, exact: true }).check();
  // One hint line, for the selected choice only.
  await expect(form.getByTestId("end-hint")).toHaveText(END_HINT[f.end]);
  if (f.untilDays !== undefined) {
    // The devnet (1 day = 1 minute) asks for a count of days; a real network for a date.
    const days = form.getByRole("spinbutton", { name: /Keep lending for/ });
    if ((await days.count()) > 0) await days.fill(String(f.untilDays));
    else
      await form
        .getByLabel(/Keep lending until/)
        .and(form.locator('input[type="date"]'))
        .fill(new Date(Date.now() + f.untilDays * 86_400_000).toISOString().slice(0, 10));
  }
  if (f.rewardsTo !== undefined || f.proceedsTo !== undefined) {
    // "Advanced · payouts" is a disclosure (<details>), not a button. Each payout is a choice
    // (the lender token's holder, or a fixed address) and the address when fixed.
    await form.getByText("Advanced · payouts", { exact: true }).click();
    if (f.rewardsTo !== undefined) {
      // The app's dropdown (components/Select): open it, then pick the option.
      await form.getByRole("combobox", { name: "Rewards go to" }).click();
      await page.getByRole("option", { name: "A fixed address" }).click();
      await form.getByRole("textbox", { name: "Send rewards to" }).fill(f.rewardsTo);
    }
    if (f.proceedsTo !== undefined) {
      await form.getByRole("combobox", { name: "Repayment goes to" }).click();
      await page.getByRole("option", { name: "A fixed address" }).click();
      await form.getByRole("textbox", { name: "Send repayments to" }).fill(f.proceedsTo);
    }
  }
  return form;
}

/** Opens the Borrow sheet of one offer from the book; returns the sheet. */
export async function openBorrow(page: Page, id: string): Promise<Locator> {
  await nav(page, "Borrow");
  const row = card(page, id);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.getByRole("button", { name: ACTIONS.borrow }).click();
  const sheet = page.getByRole("dialog", { name: /^Borrow/ });
  await expect(sheet).toBeVisible();
  return sheet;
}
