import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";
import { banSyntax, yieldloan } from "../scripts/eslint/yieldloan.js";

const SDK = "coredano-off-chain";
const local = {
  rules: {
    "use-select": banSyntax(
      ["JSXOpeningElement[name.name='select']"],
      "Native <select>: use components/Select.",
    ),
    "use-format": banSyntax(
      [
        "CallExpression[callee.property.name=/^(toLocaleDateString|toLocaleTimeString|toISOString|getUTCHours|getUTCMinutes)$/]",
        "CallExpression[callee.property.name='toLocaleString'][callee.object.type='NewExpression'][callee.object.callee.name='Date']",
        "MemberExpression[object.name='Intl'][property.name='DateTimeFormat']",
      ],
      "Raw date or clock formatting: use formatWhen / formatSpan / formatDate (or add a formatter) in lib/format.ts.",
    ),
    "use-error-message": banSyntax(
      ["JSXExpressionContainer MemberExpression[property.name='message']"],
      "An error's .message rendered in JSX: use <ErrorMessage error={e} /> or userMessage(e) from lib/errors.ts.",
    ),
    "sdk-types-only": banSyntax(
      [`ImportExpression[source.value='${SDK}']`],
      `Runtime import of ${SDK}: load the SDK only through lib/tx/sdk.ts and build against its interface (AGENTS.md rule 2).`,
    ),
    "use-deadline": banSyntax(
      [":not(ImportSpecifier) > Identifier[name='SUBMIT_MARGIN_MS']"],
      "Deadline margin math outside lib/position.ts: use takeClosed (or add a helper there that rounds the deadline with slotFloor), so the app enables an action exactly when the SDK accepts it.",
    ),
    "use-portfolio": banSyntax(
      ["CallExpression[callee.property.name='portfolio']"],
      "Portfolio read outside src/app/usePortfolio.ts: call usePortfolio(address), so every page drops a token this tab just transferred away (TX-7).",
    ),
    "use-funds-check": banSyntax(
      [
        "TSAsExpression > TSTypeReference[typeName.name='FundsOk']",
        "TSTypeAssertion > TSTypeReference[typeName.name='FundsOk']",
      ],
      "A FundsOk made by hand: get it from checkFunds(action, funds) in lib/wallet/needs.ts, so nothing is signed while the wallet is short or its balances are loading (FUNDS-1).",
    ),
    "effects-in-hooks": banSyntax(
      [
        "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name=/^use(Layout)?Effect$/]",
        "MemberExpression[object.name='React'][property.name=/^use(Layout)?Effect$/]",
      ],
      "useEffect outside a hook module: move it into a hook in src/app/ (or into a component in src/components/) and call that hook here.",
    ),
  },
};

export default defineConfig(
  { ignores: ["dist", "coverage", "public/mockServiceWorker.js"] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  reactHooks.configs.flat["recommended-latest"],
  jsxA11y.flatConfigs.recommended,
  {
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.js"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      eqeqeq: "error",
      "no-console": "error",
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: SDK,
              allowTypeImports: true,
              message: `Value import of ${SDK}: use \`import type\` and load the SDK through lib/tx/sdk.ts (AGENTS.md rule 2).`,
            },
            {
              name: "react",
              importNames: ["lazy"],
              message:
                "React.lazy keeps a failed chunk load until the tab reloads (one offline blip breaks the screen): use lazyScreen from src/app/lazyScreen.ts.",
            },
          ],
        },
      ],
      "yieldloan/no-dated-breadcrumbs": "error",
      "yieldloan/disable-needs-reason": "error",
      "no-restricted-properties": [
        "error",
        {
          object: "navigator",
          property: "clipboard",
          message:
            "The clipboard can refuse (permission, focus, http): use copyText from src/app/clipboard.ts and show its false.",
        },
      ],
    },
  },
  {
    plugins: { local, yieldloan },
    rules: {
      "local/use-select": "error",
      "local/use-format": "error",
      "local/use-error-message": "error",
      "local/sdk-types-only": "error",
      "local/effects-in-hooks": "error",
      "local/use-deadline": "error",
      "local/use-portfolio": "error",
      "local/use-funds-check": "error",
    },
  },
  // Where each rule's fix lives, and test code (fixtures build dates, tests import freely).
  {
    files: ["src/components/Select.tsx"],
    rules: { "local/use-select": "off" },
  },
  { files: ["src/lib/format.ts"], rules: { "local/use-format": "off" } },
  {
    files: ["src/components/ErrorMessage.tsx", "src/lib/errors.ts"],
    rules: { "local/use-error-message": "off" },
  },
  { files: ["src/lib/tx/sdk.ts"], rules: { "local/sdk-types-only": "off" } },
  { files: ["src/lib/position.ts"], rules: { "local/use-deadline": "off" } },
  {
    files: ["src/lib/wallet/needs.ts"],
    rules: { "local/use-funds-check": "off" },
  },
  {
    files: ["src/app/usePortfolio.ts", "src/lib/api/client.ts"],
    rules: { "local/use-portfolio": "off" },
  },
  {
    files: ["src/app/clipboard.ts"],
    rules: { "no-restricted-properties": "off" },
  },
  {
    files: ["src/app/lazyScreen.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": "off" },
  },
  {
    files: ["src/app/**", "src/components/**"],
    rules: { "local/effects-in-hooks": "off" },
  },
  {
    files: [
      "**/*.test.{ts,tsx}",
      "src/test/**",
      "src/mocks/**",
      "src/lib/api/mocks/**",
      "e2e/**",
    ],
    rules: {
      "local/use-select": "off",
      "local/use-format": "off",
      "local/use-error-message": "off",
      "local/effects-in-hooks": "off",
      "local/use-deadline": "off",
      "local/use-portfolio": "off",
      "no-restricted-properties": "off",
    },
  },
  // This file is plain JS and jsx-a11y ships no types, so type-aware rules cannot apply here.
  {
    files: ["eslint.config.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
