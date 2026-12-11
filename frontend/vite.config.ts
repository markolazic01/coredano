/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Env comes from the root .env (AGENTS.md rule 4); only VITE_* keys reach the bundle.
export default defineConfig({
  plugins: [react()],
  envDir: "..",
  // The SDK is linked from ../off-chain; let the dev server read it.
  server: { fs: { allow: [".", "../off-chain"] } },
  // Same versions in both trees: load Mesh once, not once per tree.
  resolve: {
    dedupe: [
      "@meshsdk/common",
      "@meshsdk/core-cst",
      "@meshsdk/transaction",
      "@meshsdk/wallet",
    ],
  },
  build: { reportCompressedSize: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/lib/**/*.ts"],
      exclude: ["src/lib/**/*.test.ts"],
      thresholds: { lines: 70 },
    },
  },
});
