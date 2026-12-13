import { defineConfig, devices } from "@playwright/test";

import { VERIFY_URL } from "./verify.config.js";

// `just monkey`: the seeded random walk (monkey/) against a running stack (VERIFY_URL).
export default defineConfig({
  testDir: "monkey",
  outputDir: "verify-artifacts/monkey",
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: VERIFY_URL,
    headless: true,
    trace: "retain-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
});
