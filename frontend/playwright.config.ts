import { defineConfig, devices } from "@playwright/test";

// Screenshots and in-browser axe checks of every screen and state, against the
// mocked API (`just screenshots`). Ports: INTERFACES.md section 8 gives the
// frontend stream 5320-5329; this binds 5321 unless SHOTS_URL points elsewhere.
const PORT = 5321;
const external = process.env.SHOTS_URL;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  timeout: 60_000,
  use: {
    baseURL: external ?? `http://localhost:${String(PORT)}`,
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  ...(external
    ? {}
    : {
        webServer: {
          command: `npx vite --port ${String(PORT)} --strictPort`,
          env: { VITE_API_MOCKS: "true", VITE_NETWORK: "preprod" },
          port: PORT,
          reuseExistingServer: false,
          timeout: 60_000,
        },
      }),
});
