import { defineConfig, devices } from "@playwright/test";

/** The running app the flow drives; default: the side devnet stack's frontend. */
export const VERIFY_URL = process.env.VERIFY_URL ?? "http://localhost:5351";

export default defineConfig({
  testDir: "verify",
  outputDir: "verify-artifacts/results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: VERIFY_URL,
    headless: true,
    trace: "retain-on-failure",
    actionTimeout: 60_000,
    navigationTimeout: 60_000,
  },
});
