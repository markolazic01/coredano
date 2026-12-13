// Mutation testing of the validators (on-chain/validators/*.ak and the rules in
// on-chain/lib/, tests excluded). For every condition it makes one mutant:
//   cond   a conjunct of `and {}` / a disjunct of `or {}` replaced by True
//          (and a disjunct by False), the condition of `require(..)`, `if` and
//          a boolean `expect` replaced by True, a binding-free pattern
//          `expect` removed, a `-> flag?` arm replaced by True
//   cmp    `<` <-> `<=`, `>` <-> `>=`, `==` <-> `!=`
//   bound  an integer literal on a comparison line, plus and minus one
//   logic  `&&` <-> `||`, an arm `-> True` <-> `-> False`
// Each mutant runs `aiken check` in its own copy of the project (unit tests
// first, then with property tests if those pass). A mutant every test still
// accepts survives; the run fails on any survivor not listed in
// on-chain/mutants.allow (`<key> -- <reason>`, one per line).
//
//   node scripts/mutate-onchain.mjs [--list] [--jobs N] [--only <path substring>]
//     [--match <mutant substring, as --list prints it>]

import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const ROOT = new URL("../on-chain/", import.meta.url).pathname;
const ALLOW = join(ROOT, "mutants.allow");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const JOBS = Number(opt("--jobs", 4));
const ONLY = opt("--only", "");
const MATCH = opt("--match", "");
const TIMEOUT_MS = Number(opt("--timeout", 180_000));
const MAX_SUCCESS = opt("--max-success", "200");

// ---------- source scanning ----------

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "tests" ? [] : walk(join(dir, e.name))) : e.name.endsWith(".ak") ? [join(dir, e.name)] : [],
  );
}

// The code of a line without its comment and with string contents blanked, so
// operators and literals inside traces or byte strings are never mutated.
function code(line) {
  let out = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "/" && line[i + 1] === "/") break;
    if (c === '"') {
      const end = line.indexOf('"', i + 1);
      const stop = end < 0 ? line.length : end;
      out += '"' + " ".repeat(stop - i - 1) + (end < 0 ? "" : '"');
      i = stop;
      continue;
    }
    out += c;
  }
  return out;
}

// The lines that hold validator logic: in a validator file, everything up to
// the end of the `validator` block; in a library module, everything before its
// first test. The rest is test scaffolding.
function logicLines(path, lines) {
  const keep = new Array(lines.length).fill(false);
  if (path.includes("/validators/")) {
    const start = lines.findIndex((l) => l.startsWith("validator "));
    let end = start;
    while (end < lines.length && lines[end] !== "}") end++;
    for (let i = 0; i <= end; i++) keep[i] = true;
  } else {
    const firstTest = lines.findIndex((l) => /^test /.test(l));
    for (let i = 0; i < (firstTest < 0 ? lines.length : firstTest); i++) keep[i] = true;
  }
  // Never inside `use` imports or doc comments.
  let inUse = false;
  lines.forEach((l, i) => {
    if (l.startsWith("use ")) inUse = !l.endsWith("{") ? false : true;
    else if (inUse && l.startsWith("}")) {
      keep[i] = false;
      inUse = false;
    }
    if (l.startsWith("use ") || inUse || /^\s*\/\//.test(l)) keep[i] = false;
  });
  return keep;
}

// Positions of top-level separators in `text` (a flat string), tracking depth.
function splitTopLevel(text, from, closeAt) {
  const parts = [];
  let depth = 0;
  let start = from;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if ("({[".includes(c)) depth++;
    else if (")}]".includes(c)) {
      if (depth === 0) {
        parts.push([start, i]);
        return { parts, end: i };
      }
      depth--;
    } else if (c === "," && depth === 0) {
      parts.push([start, i]);
      start = i + 1;
    }
    if (closeAt && i >= closeAt) break;
  }
  return { parts, end: text.length };
}

function mutantsOf(path, src) {
  const rel = relative(ROOT, path);
  const lines = src.split("\n");
  const keep = logicLines(path, lines);
  const codes = lines.map((l, i) => (keep[i] ? code(l) : " ".repeat(l.length)));
  // Flat text with line starts, for multi-line spans.
  const starts = [];
  let flat = "";
  codes.forEach((c) => {
    starts.push(flat.length);
    flat += c + "\n";
  });
  const lineOf = (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const out = [];
  const add = (kind, from, to, replacement) => {
    // Trim the span to its code.
    while (from < to && /\s/.test(flat[from])) from++;
    while (to > from && /\s/.test(flat[to - 1])) to--;
    if (from >= to) return;
    // `flat` and `src` share offsets: code() keeps every line's length.
    const original = src.slice(from, to);
    if (original.trim() === replacement) return;
    // Keep line numbers stable: pad the replaced span with blank lines.
    const removedLines = (original.match(/\n/g) || []).length;
    const source = src.slice(0, from) + replacement + "\n".repeat(removedLines) + src.slice(to);
    const snippet = original.replace(/\s+/g, " ").trim();
    out.push({ file: rel, line: lineOf(from) + 1, kind, key: `${rel} ${kind}: ${snippet} => ${replacement}`, source });
  };

  // Each operand of a top-level `&&` / `||` chain in [a, b): True, and False
  // for an operand of `||`.
  function operands(a, b) {
    const cuts = [];
    let depth = 0;
    for (let i = a; i < b - 1; i++) {
      const c = flat[i];
      if ("({[".includes(c)) depth++;
      else if (")}]".includes(c)) depth--;
      else if (depth === 0 && /^(&&|\|\|)$/.test(flat.slice(i, i + 2))) {
        cuts.push([i, flat.slice(i, i + 2)]);
        i++;
      }
    }
    if (cuts.length === 0) return;
    let start = a;
    cuts.push([b, null]);
    cuts.forEach(([at, op], k) => {
      const prev = k > 0 ? cuts[k - 1][1] : null;
      add("cond", start, at, "True");
      if (op === "||" || prev === "||") add("cond", start, at, "False");
      start = at + 2;
    });
  }
  // and { } / or { } blocks.
  for (const m of flat.matchAll(/\b(and|or)\s*\{/g)) {
    const open = m.index + m[0].length;
    const { parts } = splitTopLevel(flat, open);
    for (const [a, b] of parts) {
      const text = flat.slice(a, b).trim();
      if (!text) continue;
      // A `require(..)` conjunct is mutated through its condition below.
      if (!text.startsWith("require(")) add("cond", a, b, "True");
      if (m[1] === "or") add("cond", a, b, "False");
      operands(a, b);
    }
  }
  // require(cond, ..) and if cond {.
  for (const m of flat.matchAll(/(?<!fn )\brequire\(/g)) {
    const open = m.index + m[0].length;
    const { parts } = splitTopLevel(flat, open);
    if (parts.length >= 2) {
      add("cond", parts[0][0], parts[0][1], "True");
      operands(parts[0][0], parts[0][1]);
    }
  }
  for (const m of flat.matchAll(/\bif ([^\n{]+)\{/g)) {
    const a = m.index + 3;
    const b = a + m[1].length;
    add("cond", a, b, "True");
    add("cond", a, b, "False");
  }
  lines.forEach((l, i) => {
    if (!keep[i]) return;
    const c = codes[i];
    const at = starts[i];
    // expect <bool>, expect <pattern> = <value>
    const ex = c.match(/^(\s*)expect (.+)$/);
    if (ex && !/[({[]$/.test(c.trim())) {
      const body = ex[2];
      const eq = body.search(/ = /);
      if (eq < 0) add("cond", at + ex[1].length + 7, at + c.length, "True");
      else {
        const pattern = body.slice(0, eq).replace(/\b[a-z_]\w*\s*\./g, "");
        if (!/(^|[^\w.])[a-z]\w*/.test(pattern.replace(/\b_\w*/g, ""))) add("cond", at, at + c.length, "");
      }
    }
    // `-> flag?` arms
    for (const m of c.matchAll(/-> (\w+\?)\s*$/g)) add("cond", at + m.index + 3, at + m.index + 3 + m[1].length, "True");
    // Comparisons.
    const swaps = { "<": "<=", "<=": "<", ">": ">=", ">=": ">", "==": "!=", "!=": "==" };
    const cmp = [...c.matchAll(/(?<=\s)(<=|>=|==|!=|<|>)(?=\s)/g)];
    for (const m of cmp) add("cmp", at + m.index, at + m.index + m[1].length, swaps[m[1]]);
    if (cmp.length > 0)
      for (const m of c.matchAll(/(?<![\w#.])(\d[\d_]*)(?![\w.])/g)) {
        const n = BigInt(m[1].replace(/_/g, ""));
        add("bound", at + m.index, at + m.index + m[1].length, String(n + 1n));
        if (n > 0n) add("bound", at + m.index, at + m.index + m[1].length, String(n - 1n));
      }
    for (const m of c.matchAll(/(?<=\s)(&&|\|\|)(?=\s)/g)) add("logic", at + m.index, at + m.index + 2, m[1] === "&&" ? "||" : "&&");
    for (const m of c.matchAll(/-> (True|False)\s*$/g)) add("logic", at + m.index + 3, at + m.index + 3 + m[1].length, m[1] === "True" ? "False" : "True");
  });
  // Distinct sources only (a require inside an `and` is one mutant).
  const seen = new Set();
  return out.filter((m) => !seen.has(m.source) && seen.add(m.source));
}

// ---------- running ----------

function run(cmd, argv, cwd, timeout) {
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

// The test modules most likely to kill a mutant of `file`.
function nearestTests(file) {
  const name = file.replace(/^(lib|validators)\//, "").replace(/\.ak$/, "");
  const [pkg, mod] = name.split("/");
  return mod ? [name, `${pkg}/tests/${mod}`] : [name];
}

// killed | survived | invalid (does not compile) | timeout
async function verdict(dir, maxSuccess, match) {
  const filter = (match ?? []).flatMap((m) => ["-m", m]);
  const r = await run("aiken", ["check", "--seed", "42", "--max-success", maxSuccess, ...filter, "."], dir, TIMEOUT_MS);
  if (r.signal) return "timeout";
  if (r.code === 0) return "survived";
  if (/"summary"|"modules"/.test(r.stdout)) return "killed";
  return "invalid";
}

async function main() {
  const files = [...walk(join(ROOT, "validators")), ...walk(join(ROOT, "lib"))].filter((f) => f.includes(ONLY));
  const mutants = files
    .flatMap((f) => mutantsOf(f, readFileSync(f, "utf8")))
    .filter((m) => `${m.file}:${m.line} ${m.key.slice(m.file.length + 1)}`.includes(MATCH));
  if (flag("--list")) {
    for (const m of mutants) console.log(`${m.file}:${m.line} ${m.key.slice(m.file.length + 1)}`);
    console.log(`${mutants.length} mutants`);
    return;
  }
  if (!existsSync(join(ROOT, "build/packages"))) {
    console.error("on-chain/build/packages is missing: run `aiken check` in on-chain/ once first");
    process.exit(2);
  }
  const allow = new Map();
  if (existsSync(ALLOW))
    for (const l of readFileSync(ALLOW, "utf8").split("\n")) {
      if (!l.trim() || l.startsWith("#")) continue;
      const [key, reason] = l.split(" -- ");
      if (!reason) {
        console.error(`mutants.allow: no reason on "${l}"`);
        process.exit(2);
      }
      allow.set(key.trim(), reason.trim());
    }

  const started = Date.now();
  const workdirs = [];
  for (let j = 0; j < Math.min(JOBS, mutants.length); j++) {
    const dir = mkdtempSync(join(tmpdir(), "yl-mutant-"));
    for (const entry of ["aiken.toml", "aiken.lock", "lib", "validators", "build/packages"]) cpSync(join(ROOT, entry), join(dir, entry), { recursive: true });
    workdirs.push(dir);
  }
  const cleanup = () => {
    for (const dir of workdirs) rmSync(dir, { recursive: true, force: true });
  };
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      cleanup();
      process.exit(130);
    });
  const results = [];
  let next = 0;
  let done = 0;
  await Promise.all(
    workdirs.map(async (dir) => {
      while (next < mutants.length) {
        const m = mutants[next++];
        const target = join(dir, m.file);
        const original = readFileSync(join(ROOT, m.file), "utf8");
        writeFileSync(target, m.source);
        // Cheapest first: the tests next to the mutated module, then every
        // unit test, then the property tests too.
        let v = await verdict(dir, "0", nearestTests(m.file));
        if (v === "survived") v = await verdict(dir, "0");
        if (v === "survived") v = await verdict(dir, MAX_SUCCESS);
        writeFileSync(target, original);
        results.push({ ...m, verdict: v });
        if (v === "survived") console.log(`survivor ${m.file}:${m.line} ${m.key.slice(m.file.length + 1)}`);
        done++;
        if (process.stdout.isTTY) process.stdout.write(`\r${done}/${mutants.length}`);
      }
    }),
  );
  cleanup();
  if (process.stdout.isTTY) process.stdout.write("\n");

  const count = (v) => results.filter((r) => r.verdict === v).length;
  const survivors = results.filter((r) => r.verdict === "survived").sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const unexpected = survivors.filter((s) => !allow.has(s.key));
  const used = new Set(survivors.map((s) => s.key));
  const stale = MATCH ? [] : [...allow.keys()].filter((k) => !used.has(k) && (!ONLY || k.includes(ONLY)));
  for (const s of survivors) console.log(`${allow.has(s.key) ? "allowed " : "SURVIVED"} ${s.file}:${s.line} ${s.key.slice(s.file.length + 1)}`);
  for (const k of stale) console.log(`STALE    mutants.allow: ${k} (killed now, or gone: remove it)`);
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(
    `${results.length} mutants: ${count("killed")} killed, ${count("timeout")} timed out, ${count("invalid")} do not compile, ${survivors.length} survived (${survivors.length - unexpected.length} allowed) in ${secs}s`,
  );
  if (unexpected.length > 0 || stale.length > 0) process.exit(1);
}

await main();
