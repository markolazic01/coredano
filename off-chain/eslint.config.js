// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { yieldloan } from "../scripts/eslint/yieldloan.js";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "coverage",
      "node_modules",
      ".stryker-tmp",
      "reports",
      "stryker-setup-*.js",
      "settings",
      "src/**/*.generated.ts",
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
    // The browser-safe SDK: no Node built-ins, no process (INTERFACES.md section 3).
    files: ["src/yieldloan/**/*.ts", "src/index.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["node:*", "fs", "path", "dotenv"] }],
      "no-restricted-globals": ["error", "process", "Buffer"],
    },
  },
  { files: ["**/*.js", "**/*.mjs"], extends: [tseslint.configs.disableTypeChecked] },
);
