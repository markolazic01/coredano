// The live flows of `just demo` (TICKETS.md E3): real transactions on the
// devnet, signed by the demo wallets in a headless browser.
import { MeshWallet } from "@meshsdk/core";
import { expect, test } from "@playwright/test";

import { demoWallets } from "../src/wallets.js";
import {
  BACKEND,
  borrow,
  connect,
  offer,
  signAndConfirm,
  uniqueAmount,
  waitForButton,
} from "./helpers.js";

const MINUTE = 60_000;

// Demo terms of 5 minutes: the repay window (1 min) opens at minute 4 and the
// lender may claim from minute 6 (term + 1 min grace).
test("lend, borrow, then repay in the repay window", async ({ page }) => {
  const amount = uniqueAmount(30);
  await offer(page, "Lender A", amount, "5 min", "30%");
  await borrow(page, amount, "5 minutes");

  const repay = await waitForButton(page, `Repay ${amount} tUSDC`, /^Repay \d/, 7 * MINUTE);
  await repay.click();
  await signAndConfirm(page, /^Repay \d/);
  await page.getByText(/^History · /).click();
  await expect(page.getByText(`Repaid ${amount} tUSDC · got `, { exact: false })).toBeVisible();
});

test("borrow, let it default, the lender claims and its stake key earns rewards", async ({
  page,
  request,
}) => {
  const amount = uniqueAmount(60);
  await offer(page, "Lender C", amount, "5 min", "50%");
  await borrow(page, amount, "5 minutes");

  await connect(page, "Lender C");
  const claim = await waitForButton(page, `didn't repay ${amount} tUSDC`, /^Claim \d/, 9 * MINUTE);
  await claim.click();
  await signAndConfirm(page, /^Claim \d/);
  await page.getByText(/^History · /).click();
  await expect(page.getByText(/^Not repaid · claimed /).first()).toBeVisible();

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
