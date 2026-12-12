import { defineConfig } from "vitest/config";

// Devnet lifecycle tests: a running Yaci devnet (INDEXER_URL in ../.env) and a
// DEPLOYER_MNEMONIC (`just keygen`). Slow on purpose: loans of a few minutes.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    // One file at a time: every suite deploys and funds from the one deployer wallet, so two
    // in parallel spend the same UTxOs ("All inputs are spent").
    fileParallelism: false,
  },
});
