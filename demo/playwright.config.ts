import { defineConfig, devices } from "@playwright/test";

// Runs against a running `just demo` (devnet, backend, frontend). Loans of two
// minutes make the repay and default paths take minutes, hence the timeouts.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.DEMO_URL ?? "http://localhost:5173",
    headless: true,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
});
