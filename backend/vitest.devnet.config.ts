import { defineConfig } from "vitest/config";

// The faucet against the running devnet (`just -f backend/Justfile devnet-faucet`): the real SDK
// (off-chain/dist), a fresh faucet key, the deployment in DEPLOYMENT_FILE. Never part of `check`.
export default defineConfig({
  test: {
    include: ["test-devnet/**/*.test.ts"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
