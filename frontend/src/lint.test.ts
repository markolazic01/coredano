// The project lint rules (eslint.config.js): each fires on a violation, names its fix, and stays quiet where the fix lives.
import { resolve } from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

// The real config, minus type information (the snippets are not files in the TS project).
const root = resolve(import.meta.dirname, "..");
const eslint = new ESLint({
  cwd: root,
  overrideConfig: tseslint.configs.disableTypeChecked,
});

async function rules(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, {
    filePath: resolve(root, file),
  });
  return (result?.messages ?? []).map(
    (m) => `${m.ruleId ?? "parse"}: ${m.message}`,
  );
}

const cases: [
  rule: string,
  fix: RegExp,
  bad: [string, string],
  fine: [string, string],
][] = [
  [
    "local/use-select",
    /components\/Select/,
    ["screens/X.tsx", "export const X = () => <select />;\n"],
    ["components/Select.tsx", "export const X = () => <select />;\n"],
  ],
  [
    "local/use-format",
    /formatWhen/,
    ["screens/X.tsx", "export const x = new Date(0).toLocaleDateString();\n"],
    ["lib/format.ts", "export const x = new Date(0).toLocaleDateString();\n"],
  ],
  [
    "local/use-format",
    /lib\/format\.ts/,
    ["lib/x.ts", "export const x = (d: Date) => d.getUTCHours();\n"],
    ["lib/x.test.ts", "export const x = (d: Date) => d.getUTCHours();\n"],
  ],
  [
    "local/use-error-message",
    /userMessage/,
    [
      "screens/X.tsx",
      "export const X = ({ e }: { e: Error }) => <p>{e.message}</p>;\n",
    ],
    [
      "components/ErrorMessage.tsx",
      "export const X = ({ e }: { e: Error }) => <p>{e.message}</p>;\n",
    ],
  ],
  [
    "@typescript-eslint/no-restricted-imports",
    /import type/,
    [
      "lib/x.ts",
      'import { take } from "coredano-off-chain";\nexport const x = take;\n',
    ],
    [
      "lib/x.ts",
      'import type { Network } from "coredano-off-chain";\nexport type X = Network;\n',
    ],
  ],
  [
    "local/sdk-types-only",
    /lib\/tx\/sdk\.ts/,
    ["lib/x.ts", 'export const x = () => import("coredano-off-chain");\n'],
    ["lib/tx/sdk.ts", 'export const x = () => import("coredano-off-chain");\n'],
  ],
  [
    "local/use-funds-check",
    /checkFunds/,
    [
      "components/X.tsx",
      'import type { FundsOk } from "../lib/wallet/needs";\nexport const x = {} as FundsOk;\n',
    ],
    [
      "lib/wallet/needs.ts",
      'import type { FundsOk } from "./x";\nexport const x = {} as FundsOk;\n',
    ],
  ],
  [
    "local/use-deadline",
    /takeClosed/,
    [
      "lib/offerBook.ts",
      'import { SUBMIT_MARGIN_MS } from "./position";\nexport const x = (e: number, n: number) => n >= e - SUBMIT_MARGIN_MS;\n',
    ],
    ["lib/position.ts", "export const SUBMIT_MARGIN_MS = 60_000;\n"],
  ],
  [
    "local/use-portfolio",
    /usePortfolio/,
    [
      "screens/X.tsx",
      "export const x = (a: { portfolio: (x: string[]) => void }) => {\n  a.portfolio([]);\n};\n",
    ],
    [
      "app/usePortfolio.ts",
      "export const x = (a: { portfolio: (x: string[]) => void }) => {\n  a.portfolio([]);\n};\n",
    ],
  ],
  [
    "local/effects-in-hooks",
    /src\/app\//,
    [
      "screens/X.tsx",
      'import { useEffect } from "react";\nexport const X = () => {\n  useEffect(() => undefined);\n};\n',
    ],
    [
      "app/useX.ts",
      'import { useEffect } from "react";\nexport const useX = () => {\n  useEffect(() => undefined);\n};\n',
    ],
  ],
  [
    "yieldloan/no-dated-breadcrumbs",
    /delete it/,
    [
      "lib/x.ts",
      "// Owner, 13 Dec: the chip went quiet.\nexport const x = 1;\n",
    ],
    [
      "lib/x.ts",
      "// SM-S03: only the borrower side sets the vote.\nexport const x = 1;\n",
    ],
  ],
  [
    "yieldloan/disable-needs-reason",
    /add ` -- /,
    [
      "lib/x.ts",
      "// eslint-disable-next-line eqeqeq\nexport const x = 1 == 1;\n",
    ],
    [
      "lib/x.ts",
      "// eslint-disable-next-line eqeqeq -- comparing a parsed number to its string\nexport const x = 1 == 1;\n",
    ],
  ],
];

describe("project lint rules", () => {
  it.each(cases)(
    "%s fires and names its fix (%s)",
    async (rule, fix, [badFile, bad], [fineFile, fine]) => {
      const found = await rules(`src/${badFile}`, bad);
      expect(found.filter((m) => m.startsWith(`${rule}:`))).toEqual([
        expect.stringMatching(fix),
      ]);
      expect(
        (await rules(`src/${fineFile}`, fine)).filter((m) =>
          m.startsWith(`${rule}:`),
        ),
      ).toEqual([]);
    },
  );
});
