// Pipe tests for the PreToolUse hook scripts/hooks/guard-bash.sh (exit 2 = blocked).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./hooks/guard-bash.sh", import.meta.url));

function run(command) {
  const r = spawnSync("bash", [HOOK], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), encoding: "utf8" });
  return { code: r.status, err: r.stderr };
}

const BLOCKED = [
  ["yaci-devkit --version", /kills the running devnet/],
  ["yaci-devkit up", /yaci-devkit/],
  ["npx -y @bloxbean/yaci-devkit version", /yaci-devkit/],
  ["cd devnet && yaci-devkit down", /yaci-devkit/],
  ['bash -c "yaci-devkit --version"', /yaci-devkit/],
  ["just demo-down", /demo-down/],
  ["DEMO_PROFILE=side just demo-down", /demo-down/],
  ["just -f demo/Justfile down", /demo-down/],
  ["just demo", /side/],
  ["just demo fresh", /side/],
  ["cd x; just demo", /side/],
  ["just -f demo/Justfile up", /side/],
  ["git stash", /push -m/],
  ["git stash pop", /push -m/],
  ["git stash -u", /push -m/],
  ["git stash push -u", /push -m/],
  ["git stash apply stash@{0}", /push -m/],
  ['git stash push -m "wip" && git stash pop', /push -m/],
  ["git -C ../other stash drop", /push -m/],
];

const ALLOWED = [
  "ls",
  "npm ls -g @bloxbean/yaci-devkit",
  "grep -rn yaci-devkit docs",
  "curl -s http://localhost:10000/local-cluster/api/addresses/topup",
  "just doctor",
  "just check",
  "just demo-plan",
  "DEMO_PROFILE=side just demo",
  "just -f demo/Justfile side",
  "just -f demo/Justfile side-down",
  "just -f demo/Justfile e2e",
  "just e2e",
  "git status && git log --oneline -3",
  "git stash list",
  "git stash show -p abc123",
  'git stash push -u -m "lane-a wip"',
  "git stash push --message=tag -- file.ts",
  'echo "use git stash push -m"',
];

for (const [cmd, why] of BLOCKED) {
  test(`blocks: ${cmd}`, () => {
    const r = run(cmd);
    assert.equal(r.code, 2, `exit ${r.code}`);
    assert.match(r.err, why);
  });
}

for (const cmd of ALLOWED) {
  test(`allows: ${cmd}`, () => {
    const r = run(cmd);
    assert.equal(r.code, 0, r.err);
  });
}

test("allows a call with no command (another tool's input)", () => {
  const r = spawnSync("bash", [HOOK], { input: JSON.stringify({ tool_input: {} }), encoding: "utf8" });
  assert.equal(r.status, 0);
});
