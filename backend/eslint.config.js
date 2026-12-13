// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { yieldloan } from "../scripts/eslint/yieldloan.js";

export default tseslint.config(
  { ignores: ["dist", "coverage", "node_modules", ".cache"] },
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
    files: ["src/**/*.ts"],
    ignores: ["src/chain/blockfrost.ts", "src/price/sources.ts", "src/config.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.object.name='z'][callee.property.name='object']",
          message:
            "Use z.strictObject: an unknown field in our files and requests must fail, not be dropped (deployments/preview.json lost price.referenceScript). Third-party responses only: z.object with an eslint-disable reason.",
        },
      ],
    },
  },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
);
