import { defineConfig, mergeConfig } from "vitest/config";

import base from "./vitest.config.js";

// Stryker's runs: the unit and model tests without the differential test, whose
// thousands of script evaluations would run once per mutant.
export default mergeConfig(
  base,
  defineConfig({
    test: { exclude: ["src/yieldloan/validator.model.test.ts", "node_modules/**"] },
  }),
);
