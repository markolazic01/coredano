// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { yieldloan } from "../scripts/eslint/yieldloan.js";

export default tseslint.config(
  // .run-*: the gitignored run dirs of side stacks (DEMO_RUN_DIR), like .run.
  {
    ignores: [
      "node_modules",
      "test-results",
      "playwright-report",
      ".run",
      ".run-*",
      "verify-artifacts",
      "bombadil",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    plugins: { yieldloan },
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      eqeqeq: "error",
      "no-console": "error",
      "yieldloan/no-dated-breadcrumbs": "error",
      "yieldloan/disable-needs-reason": "error",
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: {
        process: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
  },
);
