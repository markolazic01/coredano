// The live flows of `just demo` (TICKETS.md E3): real transactions on the
// devnet, signed by the demo wallets in a headless browser.
import { MeshWallet } from "@meshsdk/core";
import { expect, test } from "@playwright/test";

import { demoWallets } from "../src/wallets.js";
import { BACKEND, borrow, connect, offer, signAndConfirm, waitForButton } from "./helpers.js";

const MINUTE = 60_000;

test("lend, borrow, then repay in the repay window", async ({ page }) => {
  await offer(page, "Lender A", "2 minutes", "30%");
  await borrow(page, "2 minutes", "30%");

  await page.goto("/loans");
  await connect(page, "Borrower");
  // A two-minute loan: the repay window opens a minute after it does.
  await waitForButton(page, "My loans", "Repay", 3 * MINUTE);
  await page.getByRole("button", { name: "Repay", exact: true }).first().click();
  await signAndConfirm(page);
  await expect(page.getByRole("cell", { name: "Repaid" }).first()).toBeVisible();
});

test("borrow, let it default, the lender claims and its stake key earns rewards", async ({
  page,
  request,
}) => {
  await offer(page, "Lender C", "2 minutes", "50%");
  await borrow(page, "2 minutes", "50%");

  await page.goto("/lend");
  await connect(page, "Lender C");
  // default_from = maturity + grace: three minutes after the loan opens.
  await waitForButton(page, "Lend", "Claim ADA", 5 * MINUTE);
  await page.getByRole("button", { name: "Claim ADA", exact: true }).first().click();
  await signAndConfirm(page);
  await expect(page.getByRole("cell", { name: "ADA claimed" }).first()).toBeVisible();

  // The locked collateral sat at the script under Lender C's stake credential,
  // delegated by `just demo`; its rewards reach that credential, not the borrower.
  const stakeAddress = await rewardAddressOf("Lender C");
  await expect
    .poll(
      async () => {
        const res = await request.get(`${BACKEND}/api/rewards?stake=${stakeAddress}`);
        const body = (await res.json()) as { totalLovelace: string };
        return BigInt(body.totalLovelace);
      },
      { timeout: 8 * MINUTE, intervals: [10_000] },
    )
    .toBeGreaterThan(0n);
});

async function rewardAddressOf(label: string): Promise<string> {
  const spec = demoWallets().find((w) => w.label === label);
  if (spec === undefined) throw new Error(`no demo wallet ${label}`);
  const wallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: spec.words.split(" ") },
  });
  await wallet.init();
  const [address] = await wallet.getRewardAddresses();
  if (address === undefined) throw new Error(`${label} has no reward address`);
  return address;
}
