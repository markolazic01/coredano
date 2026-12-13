// Proves every architecture rule fires: cruises fixture/, a tree laid out like the repo with
// one planted bad import per rule, and fails unless each rule in ../../.dependency-cruiser.cjs
// reports at least one violation there. Run by `just arch`.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const config = fileURLToPath(new URL("../../.dependency-cruiser.cjs", import.meta.url));
const rules = createRequire(import.meta.url)(config).forbidden.map((r) => r.name);
let out = "";
try {
  out = execFileSync(`${here}node_modules/.bin/depcruise`, ["--config", config, "--output-type", "json", "."], {
    cwd: `${here}fixture`,
    encoding: "utf8",
  });
} catch (err) {
  out = err.stdout; // depcruise exits non-zero on violations, which is the point here
}
const fired = new Set(JSON.parse(out).summary.violations.map((v) => v.rule.name));
const silent = rules.filter((r) => !fired.has(r));
if (silent.length > 0) {
  console.error(`✗ architecture rules that no longer catch their planted import: ${silent.join(", ")}`);
  process.exit(1);
}
console.log(`✓ all ${rules.length} architecture rules catch their planted import`);
