import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { check, covers, tsTestNames } from "./check-rule-ids.mjs";

const DOC = `# doc
## 2. Test files
| Alias | File | Owner |
|---|---|---|
| \`oc/take\` | \`on-chain/lib/yieldloan/tests/<name>.ak\` | 1a |
| \`sdk/model\` | \`off-chain/src/lifecycle*.model.test.ts\` | 1c |
| \`e2e/ucN\` | \`demo/e2e/ucN-<name>.spec.ts\` | 1f |
## 3. Rules
| Id | Rule | Must fail | On-chain | SDK | e2e |
|---|---|---|---|---|---|
| SM-T01 | r | f | oc/take | sdk/model | e2e/uc2 |
| EC-01 | r | f | oc/take | sdk/model | — |
## 7. Use cases
| UC | Flow | e2e file | Key checks |
|---|---|---|---|
| UC2 | take | \`uc2-take.spec.ts\` | k |
## 8. Trial
\`trial/elsewhere.ak\` lives on another branch.
`;

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "rule-ids-"));
  for (const [path, body] of Object.entries({ "docs/v1/STATE_MACHINES.md": DOC, ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

const GOOD = {
  "on-chain/lib/yieldloan/tests/take.ak": "test sm_t01_spends_an_offer() { True }\ntest ec_01_stale() { True }\n",
  "off-chain/src/lifecycle-loan.model.test.ts": 'it("SM-T01 take", () => {});\nit.each([1])("EC-01 %s", () => {});\n',
  "demo/e2e/uc2-take.spec.ts": 'test("UC2 SM-T01 take", async () => {});\n',
};

test("passes when every id is named by a test in every layer its row names", () => {
  assert.deepEqual(check(repo(GOOD)).errors, []);
});

test("fails when an id is named by no test", () => {
  const { errors } = check(repo({ ...GOOD, "demo/e2e/uc2-take.spec.ts": 'test("take", async () => {});\n' }));
  assert.ok(errors.some((e) => e.startsWith("UC2 is named by no test")), errors.join("\n"));
});

test("fails when a layer the row names has no test with the id (the id is covered elsewhere)", () => {
  const { errors } = check(repo({ ...GOOD, "off-chain/src/lifecycle-loan.model.test.ts": 'it.each([1])("EC-01 %s", () => {});\n' }));
  assert.deepEqual(errors.length, 1, errors.join("\n"));
  assert.match(errors[0], /^SM-T01: its SDK column names sdk\/model/);
});

test("fails when a test file the doc names is missing (a stale row)", () => {
  const files = { ...GOOD };
  delete files["off-chain/src/lifecycle-loan.model.test.ts"];
  files["off-chain/src/lifecycle-old.test.ts"] = 'it("SM-T01 EC-01", () => {});\n';
  const { errors } = check(repo(files));
  assert.ok(errors.some((e) => e.includes("alias `sdk/model` stands for `off-chain/src/lifecycle*.model.test.ts`, which no file matches")), errors.join("\n"));
});

test("skipped and todo tests do not count", () => {
  assert.deepEqual(tsTestNames('it.skip("SM-T01 a", f); it.todo("SM-T01 b"); describe.skipIf(x)("SM-T01 c", f)'), ["SM-T01 c"]);
});

test("an id is not covered by a longer one", () => {
  assert.equal(covers("UC10 protocol", "UC1"), false);
  assert.equal(covers("SM-T010", "SM-T01"), false);
  assert.equal(covers("sm_t01_x", "SM-T01"), true);
  assert.equal(covers("UC1 UC2 offer", "UC2"), true);
});
