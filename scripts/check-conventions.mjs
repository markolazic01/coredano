// Repo conventions that used to be prose (docs/QUALITY.md, AGENTS.md). Each message names the fix.
// Usage: node scripts/check-conventions.mjs [root]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGES = ["off-chain", "backend", "frontend", "demo", "tools/arch"];
const TS_PACKAGES = ["off-chain", "backend", "frontend", "demo"];
const TS_FLAGS = [
  "strict",
  "noUncheckedIndexedAccess",
  "exactOptionalPropertyTypes",
  "noImplicitOverride",
  "noFallthroughCasesInSwitch",
];
const EXACT = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

/** Every dependency pinned to an exact version (local file: links allowed). */
export function pinnedDeps(pkgJson, file) {
  const out = [];
  for (const kind of ["dependencies", "devDependencies", "optionalDependencies"]) {
    for (const [name, v] of Object.entries(pkgJson[kind] ?? {})) {
      if (!EXACT.test(v) && !v.startsWith("file:")) {
        out.push(`${file}: ${name}@${v} is not pinned; use the exact version (npm i -E ${name}@<version>)`);
      }
    }
  }
  return out;
}

/** The strict TypeScript flags, on in every package's tsconfig.json. */
export function tsFlags(tsconfig, file) {
  const opts = tsconfig.compilerOptions ?? {};
  return TS_FLAGS.filter((f) => opts[f] !== true).map(
    (f) => `${file}: compilerOptions.${f} must be true (the same strict settings in every package)`,
  );
}

const PATH = /`((?:\.claude|\.github|on-chain|off-chain|backend|frontend|demo|devnet|docs|spec|scripts|tools|blueprint|landing|hosting)\/[^`\s<>*]+)`/g;

/** Every repo path an agent-facing text names in backticks exists (from the root or the text's own
 * folder), or is a gitignored output such as `.env` or a screenshot folder. */
export function livePaths(text, file, exists) {
  const out = [];
  for (const [, raw] of text.matchAll(PATH)) {
    const path = raw.replace(/[),.:;]+$/, "").split(/[#(]/)[0];
    if (!exists(path)) out.push(`${file}: names \`${path}\`, which does not exist; fix the path or delete the line`);
  }
  return out;
}

/** The agent-facing texts: every AGENTS.md / CLAUDE.md, skills, cursor rules, docs/QUALITY.md, docs/CARDANO.md. */
export function agentTexts(root) {
  const found = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (["node_modules", ".git", "dist", "coverage", "worktrees"].includes(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (
        ["AGENTS.md", "CLAUDE.md", "SKILL.md"].includes(e.name) ||
        rel.startsWith(".cursor/rules/") ||
        ["docs/QUALITY.md", "docs/CARDANO.md"].includes(rel)
      ) {
        found.push(rel);
      }
    }
  };
  walk("");
  return found.sort();
}

export function check(root) {
  const read = (f) => readFileSync(join(root, f), "utf8");
  const errors = [];
  for (const p of PACKAGES) {
    const f = `${p}/package.json`;
    if (existsSync(join(root, f))) errors.push(...pinnedDeps(JSON.parse(read(f)), f));
  }
  for (const p of TS_PACKAGES) {
    const f = `${p}/tsconfig.json`;
    if (existsSync(join(root, f))) errors.push(...tsFlags(JSON.parse(read(f)), f));
  }
  const ignored = (p) => {
    try {
      execFileSync("git", ["check-ignore", "-q", "--no-index", p], { cwd: root, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  for (const f of agentTexts(root)) {
    const here = dirname(f);
    const exists = (p) =>
      [p, join(here, p)].some((q) => existsSync(join(root, q)) || ignored(q) || ignored(`${q}/`));
    errors.push(...livePaths(read(f), f, exists));
  }
  return errors;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? join(fileURLToPath(import.meta.url), "../..");
  const errors = check(root);
  for (const e of errors) console.error(`✗ ${e}`);
  if (errors.length) process.exit(1);
  console.log(`✓ conventions: pinned deps, strict tsconfig, live paths in ${agentTexts(root).length} agent texts (${relative(process.cwd(), root) || "."})`);
}
