#!/usr/bin/env node
// Every rule id defined in docs/v1/STATE_MACHINES.md (SM-*, NP-*, EC-*, UC*) must be
// named by at least one test, and every test file or alias the doc names must exist.
// Test names: Aiken `test sm_t04_...`, Vitest / Playwright titles containing `SM-T04`.
// Usage: node scripts/check-rule-ids.mjs [repo root]   (exit 1 on any gap)
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.argv[2] ?? join(fileURLToPath(import.meta.url), "..", "..");
const DOC = "docs/v1/STATE_MACHINES.md";
const SKIP_DIRS = new Set(["node_modules", "dist", "coverage", ".git", ".claude", "build", "trial"]);
const TEST_FILE = /\.(test|spec)\.tsx?$/;

export function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name), out);
    } else out.push(join(dir, e.name));
  }
  return out;
}

/** Ids defined by the doc: the first cell of a table row. */
export function definedIds(doc) {
  const ids = [];
  for (const m of doc.matchAll(/^\|\s*((?:SM-[A-Z]+\d+)|(?:NP-\d+)|(?:EC-\d+)|(?:UC\d+))\s*\|/gm)) ids.push(m[1]);
  return [...new Set(ids)];
}

function skipParens(src, i) {
  // src[i] === "("; returns the index after the matching ")"
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
    else if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
    }
  }
  return src.length;
}

/** Titles of it / test / describe calls in a TS test file (.skip and .todo excluded). */
export function tsTestNames(src) {
  const names = [];
  const call = /\b(?:it|test|describe)((?:\.\w+)*)\s*\(/g;
  for (let m; (m = call.exec(src)); ) {
    const mods = m[1].split(".").filter(Boolean);
    if (mods.includes("skip") || mods.includes("todo")) continue;
    let i = m.index + m[0].length - 1;
    if (["each", "for", "skipIf", "runIf"].includes(mods.at(-1))) {
      i = skipParens(src, i);
      while (/\s/.test(src[i] ?? "")) i++;
      if (src[i] !== "(") continue;
    }
    i++;
    while (/\s/.test(src[i] ?? "")) i++;
    const q = src[i];
    if (q !== '"' && q !== "'" && q !== "`") continue;
    let j = i + 1;
    for (; j < src.length && src[j] !== q; j++) if (src[j] === "\\") j++;
    names.push(src.slice(i + 1, j));
  }
  return names;
}

/** Aiken test names (`test sm_c01_...(`). */
export function akTestNames(src) {
  return [...src.matchAll(/^\s*test\s+([a-z0-9_]+)/gm)].map((m) => m[1]);
}

/** A test name covers an id when it contains it (`SM-T04`, or Aiken `sm_t04`), not as a prefix of a longer id. */
export function covers(name, id) {
  const aiken = id.toLowerCase().replace("-", "_");
  const esc = (s) => s.replace(/[-]/g, "\\-");
  return new RegExp(`(^|[^A-Za-z0-9])(${esc(id)}|${aiken})(?![0-9])`).test(name);
}

const FILE_REF = /`([^`\s]+\.(?:test|spec)\.tsx?|[^`\s]+\.ak)`/g;
const LAYER_REF = /(?<![\w/])((?:oc|sdk|dn|e2e)\/[a-z][A-Za-z0-9-]*)/g;

/** Test file paths the doc names in backticks (`ucN` read as a wildcard). */
export function namedFiles(text) {
  return [...new Set([...text.matchAll(FILE_REF)].map((m) => m[1].replace("ucN", "uc*")))];
}

/** Alias -> the file patterns it stands for (section 2 table; `<name>` is the alias's leaf). */
export function aliases(doc) {
  const map = new Map();
  const section = doc.split(/^## 2\./m)[1]?.split(/^## 3\./m)[0] ?? "";
  for (const row of section.split("\n").filter((l) => l.startsWith("| `"))) {
    const [, names, file] = row.split("|").map((c) => c.trim());
    const paths = [...file.matchAll(/`([^`]+\.(?:test\.tsx?|spec\.tsx?|ak))`/g)].map((m) => m[1]);
    for (const [, alias] of names.matchAll(/`([^`]+)`/g)) {
      const leaf = alias.split("/")[1];
      map.set(
        alias,
        paths.map((path) =>
          alias === "e2e/ucN"
            ? path.replace("uc*-<name>", "uc*-*")
            : path.replace(/<name minus "([^"]+)">/, (_, pre) => leaf.replace(pre, "")).replace("<name>", leaf),
        ),
      );
    }
  }
  return map;
}

/** Each layer cell of an id row: [id, layer column header, file patterns it requires, label]. */
export function layerCells(doc, table) {
  const out = [];
  let header = [];
  for (const line of doc.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells[0] === "Id") header = cells;
    const id = cells[0].match(/^(SM-[A-Z]+\d+|NP-\d+|EC-\d+)$/)?.[1];
    if (!id) continue;
    for (const col of ["On-chain", "SDK", "e2e"]) {
      const cell = cells[header.indexOf(col)] ?? "";
      for (const [, layer] of cell.matchAll(LAYER_REF)) {
        const pats = /^e2e\/uc\d+$/.test(layer) ? [`demo/e2e/${layer.slice(4)}-*.spec.ts`] : table.get(layer);
        if (pats) out.push([id, col, pats, layer]);
      }
      for (const f of namedFiles(cell)) out.push([id, col, [f], f]);
    }
  }
  return out;
}

function globRe(pattern) {
  return new RegExp(`(^|/)${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);
}

function testNames(root, f) {
  const src = readFileSync(join(root, f), "utf8");
  if (TEST_FILE.test(f)) return tsTestNames(src);
  if (f.endsWith(".ak") && f.startsWith("on-chain/")) return akTestNames(src);
  return [];
}

export function check(root) {
  // Section 8 records a trial on another branch; its files are not on this one.
  const doc = readFileSync(join(root, DOC), "utf8").split(/^## 8\./m)[0];
  const files = walk(root).map((f) => relative(root, f).split(sep).join("/"));
  const names = new Map(files.map((f) => [f, testNames(root, f)]));
  const matching = (p) => files.filter((f) => globRe(p).test(f));
  const errors = [];

  // 1. every named file, alias and layer resolves to a real file
  for (const f of namedFiles(doc)) {
    if (!f.includes("<") && !matching(f).length)
      errors.push(`${DOC} names \`${f}\`, which no file matches: fix the path in the doc or restore the test file`);
  }
  const table = aliases(doc);
  for (const [alias, pats] of table) {
    for (const p of pats) if (!p.includes("<") && !matching(p).length) errors.push(`${DOC}: alias \`${alias}\` stands for \`${p}\`, which no file matches`);
  }
  for (const [, layer] of doc.matchAll(LAYER_REF)) {
    if (layer === "e2e/ucN") continue;
    if (/^e2e\/uc\d+$/.test(layer)) {
      if (!matching(`demo/e2e/${layer.slice(4)}-*.spec.ts`).length) errors.push(`${DOC} cites \`${layer}\`, but there is no demo/e2e/${layer.slice(4)}-*.spec.ts`);
    } else if (!table.has(layer)) errors.push(`${DOC} cites layer \`${layer}\`, which section 2 does not define`);
  }

  // 2. every id is named by a test, in every layer its row names
  const all = [...names.values()].flat();
  const ids = definedIds(doc);
  for (const id of ids) {
    if (!all.some((n) => covers(n, id)))
      errors.push(`${id} is named by no test: add a test whose title contains "${id}" (Aiken: ${id.toLowerCase().replace("-", "_")}_...)`);
  }
  const cells = layerCells(doc, table);
  for (const [id, col, pats, label] of cells) {
    const inLayer = pats.flatMap(matching).flatMap((f) => names.get(f) ?? []);
    if (!inLayer.some((n) => covers(n, id)))
      errors.push(`${id}: its ${col} column names ${label} (${pats.join(", ")}), but no test there has "${id}" in its title`);
  }
  return { errors: [...new Set(errors)], ids: ids.length, cells: cells.length, tests: all.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { errors, ids, cells, tests } = check(ROOT);
  for (const e of errors) console.error(`✗ ${e}`);
  if (errors.length) {
    console.error(`✗ rule ids: ${errors.length} gaps in ${DOC} (see docs/v1/STATE_MACHINES.md section 2 for the layers)`);
    process.exit(1);
  }
  console.log(`✓ rule ids: ${ids} ids and ${cells} layer cells in ${DOC}, each named by a test there (${tests} tests scanned)`);
}
