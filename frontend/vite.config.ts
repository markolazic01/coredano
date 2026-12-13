/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Env comes from the root .env (AGENTS.md rule 4); only VITE_* keys reach the bundle.
export default defineConfig({
  plugins: [react()],
  envDir: "..",
  // The SDK is linked from ../off-chain, and the mock API imports the
  // back-test table (docs/v1/backtest/risk.json); let the dev server read them.
  server: { fs: { allow: [".", "../off-chain", "../docs/v1/backtest"] } },
  // Same versions in both trees: load Mesh once, not once per tree.
  // Some of Mesh's dependencies still say `global` for the global object.
  define: { global: "globalThis" },
  resolve: {
    // Mesh (wallet signing, the SDK) imports Node's buffer, crypto, events, process and stream; the
    // browser gets npm ports, and a shim for the two crypto calls it makes.
    alias: {
      buffer: local("node_modules/buffer/index.js"),
      crypto: local("src/shims/crypto.ts"),
      events: local("node_modules/events/events.js"),
      process: local("node_modules/process/browser.js"),
      stream: local("node_modules/stream-browserify/index.js"),
    },
    dedupe: [
      "@meshsdk/common",
      "@meshsdk/core-cst",
      "@meshsdk/transaction",
      "@meshsdk/wallet",
    ],
  },
  build: { reportCompressedSize: true },
  test: {
    // CI runners are about 3x slower than a dev machine; screen tests render the whole app.
    testTimeout: process.env.CI ? 30_000 : 5_000,
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/lib/**/*.ts", "src/shims/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      thresholds: { lines: 70 },
    },
  },
});
