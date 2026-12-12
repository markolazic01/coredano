// Starts a long-running command in its own process group, logs to a file and
// records its PID in $DEMO_RUN_DIR (default demo/.run), so down.sh can stop it with
// everything it spawned.
//   node spawn.mjs <name> <cwd> <command> [args...]
import { spawn } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [name, cwd, command, ...args] = process.argv.slice(2);
if (!name || !cwd || !command) {
  process.stderr.write("usage: node spawn.mjs <name> <cwd> <command> [args...]\n");
  process.exit(2);
}
const run = process.env.DEMO_RUN_DIR ?? resolve(import.meta.dirname, "..", ".run");
mkdirSync(run, { recursive: true });
const log = openSync(resolve(run, `${name}.log`), "w");
const child = spawn(command, args, { cwd, detached: true, stdio: ["ignore", log, log] });
writeFileSync(resolve(run, `${name}.pid`), String(child.pid));
child.unref();
