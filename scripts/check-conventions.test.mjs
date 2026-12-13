import { test } from "node:test";
import assert from "node:assert/strict";
import { livePaths, pinnedDeps, tsFlags } from "./check-conventions.mjs";

test("a caret range fails and names the exact-pin fix; exact and file: pass", () => {
  // the scaffold's off-chain/package.json (b582e8d)
  const bad = pinnedDeps({ dependencies: { dotenv: "^16.4.0" } }, "p.json");
  assert.equal(bad.length, 1);
  assert.match(bad[0], /npm i -E dotenv/);
  assert.deepEqual(pinnedDeps({ dependencies: { a: "1.2.3", b: "file:../off-chain", c: "2.0.0-beta.1" } }, "p"), []);
});

test("a missing strict flag fails; all five pass", () => {
  // the scaffold's off-chain/tsconfig.json had only "strict"
  assert.equal(tsFlags({ compilerOptions: { strict: true } }, "t").length, 4);
  const all = Object.fromEntries(
    ["strict", "noUncheckedIndexedAccess", "exactOptionalPropertyTypes", "noImplicitOverride", "noFallthroughCasesInSwitch"].map((f) => [f, true]),
  );
  assert.deepEqual(tsFlags({ compilerOptions: all }, "t"), []);
});

test("a backticked path that does not exist fails; existing ones and non-paths pass", () => {
  // frontend/AGENTS.md at c2f75d7 named docs/screenshots/v1/ while the shots were in v2/
  const text = "re-shoots `docs/screenshots/v1/`; see `docs/QUALITY.md#gate`, `just check`, `src/lib/x.ts`.";
  const exists = (p) => p === "docs/QUALITY.md";
  const out = livePaths(text, "frontend/AGENTS.md", exists);
  assert.equal(out.length, 1);
  assert.match(out[0], /docs\/screenshots\/v1\/.*fix the path or delete the line/);
});
