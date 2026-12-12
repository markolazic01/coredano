// DM-UP-*: scripts/up.sh preflight, run for real in dry-run mode on ports 5345..5349.
//   DM-UP-01 attach mode uses a healthy devnet and never starts one when there is none
//   DM-UP-02 a busy backend or frontend port stops the run before anything starts
//   DM-UP-03 attach mode refuses `fresh` (it never restarts a devnet)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";

const UP = resolve(import.meta.dirname, "..", "scripts", "up.sh");
const FAKE_DEVNET = 5348;
const NOTHING = 5349;
const BUSY = 5347;

// A yaci-devkit on PATH that only leaves a mark: the tests prove it is never called.
const bin = mkdtempSync(join(tmpdir(), "fake-bin-"));
const mark = join(bin, "yaci-called");
writeFileSync(join(bin, "yaci-devkit"), `#!/bin/sh\ntouch '${mark}'\n`);
chmodSync(join(bin, "yaci-devkit"), 0o755);

/** Runs up.sh without blocking this process, which serves the fake devnet. */
function up(
  env: Record<string, string>,
  args: string[] = [],
): Promise<{ code: number | null; out: string }> {
  const child = spawn("sh", [UP, ...args], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      DEMO_DRY_RUN: "1",
      DEMO_PROFILE: "side",
      DEMO_BACKEND_PORT: "5345",
      DEMO_FRONTEND_PORT: "5346",
      DEMO_RUN_DIR: mkdtempSync(join(tmpdir(), "run-")),
      ...env,
    },
  });
  let out = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  child.stderr.on("data", (d: Buffer) => (out += d.toString()));
  return new Promise((done) =>
    child.on("close", (code) => {
      done({ code, out });
    }),
  );
}

const listen = (port: number, handler: RequestListener) =>
  new Promise<Server>((done) => {
    const s = createServer(handler);
    s.listen(port, "127.0.0.1", () => {
      done(s);
    });
  });

let devnet: Server;
let busy: Server;
before(async () => {
  devnet = await listen(FAKE_DEVNET, (req, res) => {
    res.writeHead(req.url === "/api/v1/blocks/latest" ? 200 : 404).end("{}");
  });
  busy = await listen(BUSY, (_req, res) => res.end("busy"));
});
after(() => {
  devnet.close();
  busy.close();
});

void describe("up.sh preflight", { timeout: 180_000 }, () => {
  void it("DM-UP-01 passes: attach mode reuses a healthy devnet", async () => {
    const r = await up({ DEMO_CHAIN_URL: `http://localhost:${String(FAKE_DEVNET)}/api/v1` });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /profile side · devnet reuse/);
    assert.match(r.out, /backend http:\/\/localhost:5345 · frontend http:\/\/localhost:5346/);
    assert.ok(!existsSync(mark));
  });

  void it("DM-UP-01 fails: attach mode with no devnet stops and never starts one", async () => {
    const r = await up({ DEMO_CHAIN_URL: `http://localhost:${String(NOTHING)}/api/v1` });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /attach mode never starts one/);
    assert.ok(!existsSync(mark), "yaci-devkit was called");
  });

  void it("DM-UP-02 fails: a busy port stops the run", async () => {
    const r = await up({
      DEMO_CHAIN_URL: `http://localhost:${String(FAKE_DEVNET)}/api/v1`,
      DEMO_BACKEND_PORT: String(BUSY),
    });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`port ${String(BUSY)} is in use`));
  });

  void it("DM-UP-03 fails: attach mode refuses fresh; a bad config refuses everything", async () => {
    const fresh = await up({ DEMO_CHAIN_URL: `http://localhost:${String(FAKE_DEVNET)}/api/v1` }, [
      "fresh",
    ]);
    assert.equal(fresh.code, 1, fresh.out);
    assert.match(fresh.out, /never restarts a devnet/);
    const live = await up({ DEMO_BACKEND_PORT: "8787" });
    assert.equal(live.code, 1, live.out);
    assert.match(live.out, /5300\.\.5399/);
    assert.ok(!existsSync(mark));
  });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A process in its own group, as spawn.mjs starts them; this test owns it. */
function sleeper(): number {
  const child = spawn("sleep", ["120"], { detached: true, stdio: "ignore" });
  child.unref();
  if (child.pid === undefined) throw new Error("no pid");
  return child.pid;
}

void describe("down.sh", { timeout: 60_000 }, () => {
  void it("DM-DOWN-01 passes: stops the processes recorded in its run dir", async () => {
    const run = mkdtempSync(join(tmpdir(), "run-"));
    const pid = sleeper();
    writeFileSync(join(run, "backend.pid"), String(pid));
    const r = await new Promise<string>((done) => {
      const c = spawn("sh", [resolve(import.meta.dirname, "..", "scripts", "down.sh")], {
        env: { ...process.env, DEMO_PROFILE: "side", DEMO_RUN_DIR: run },
      });
      let out = "";
      c.stdout.on("data", (d: Buffer) => (out += d.toString()));
      c.on("close", () => {
        done(out);
      });
    });
    assert.match(r, /stopped backend/);
    assert.equal(alive(pid), false);
  });

  void it("DM-DOWN-01 fails: attach mode never stops a devnet, even one in its run dir", async () => {
    const run = mkdtempSync(join(tmpdir(), "run-"));
    const pid = sleeper();
    writeFileSync(join(run, "devnet.pid"), String(pid));
    writeFileSync(join(run, "devnet-children.pids"), `${String(pid)}\n`);
    const r = await new Promise<string>((done) => {
      const c = spawn("sh", [resolve(import.meta.dirname, "..", "scripts", "down.sh")], {
        env: { ...process.env, DEMO_PROFILE: "side", DEMO_RUN_DIR: run },
      });
      let out = "";
      c.stdout.on("data", (d: Buffer) => (out += d.toString()));
      c.on("close", () => {
        done(out);
      });
    });
    assert.match(r, /leaving the devnet alone/);
    assert.equal(alive(pid), true);
    process.kill(-pid, "SIGTERM");
  });
});
