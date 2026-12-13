import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Runs of the differential test (validator.model.test.ts); the deep recipe asks for more.
    provide: { diffRuns: Number(process.env.DIFF_RUNS ?? 0) },
    coverage: {
      provider: "v8",
      include: ["src/yieldloan/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/test/**"],
      thresholds: { lines: 85 },
    },
  },
});
