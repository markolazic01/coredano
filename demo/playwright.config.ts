import { defineConfig, devices } from "@playwright/test";

import { demoConfig } from "./src/config.js";

// Runs against a running demo (`just demo` with DEMO_E2E_WALLETS=1, or the side profile).
// Each spec file has its own wallets (src/wallets.ts, E2E_SPECS), so files run in parallel;
// tests inside a file run in order. Loans run in real time (2 to 3 minute terms), hence the
// timeouts; the slowest spec waits for staking rewards (about 5 devnet epochs).
const config = demoConfig();

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: Number(process.env.DEMO_E2E_WORKERS ?? 10),
  retries: 0,
  timeout: 15 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  // Tests tagged @price move the shared price record: they run after every other test, so a
  // collateral check elsewhere never sees the price change under it.
  projects: [
    { name: "flows", grepInvert: process.env.E2E_FULL ? /@price/ : /@price|@full/ },
    {
      name: "price",
      grep: /@price/,
      // Both tests move the one price record (re-price, then stale): one at a time.
      workers: 1,
      ...(process.env.E2E_FULL ? {} : { grepInvert: /@full/ }),
      dependencies: ["flows"],
    },
  ],
  use: {
    baseURL: process.env.DEMO_URL ?? config.frontendUrl,
    headless: true,
    trace: "retain-on-failure",
    // A page that stops responding fails in a minute instead of hanging until the test timeout.
    actionTimeout: 60_000,
    navigationTimeout: 60_000,
    ...devices["Desktop Chrome"],
  },
});
