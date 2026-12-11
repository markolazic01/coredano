import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/yieldloan/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/test/**"],
      thresholds: { lines: 85 },
    },
  },
});
