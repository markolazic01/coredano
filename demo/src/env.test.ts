// DM-ENV-*: each demo process gets the ports, chain, deployment and wallets of its profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";

import { demoConfig } from "./config.js";
import { processEnv, rootEnvKeys, shellLines } from "./env.js";

const side = demoConfig({ DEMO_PROFILE: "side", DEMO_DEPLOYMENT: "/tmp/side/devnet.json" });
const main = demoConfig({});

void describe("process environment", () => {
  void it("DM-ENV-01 passes: side processes bind 5330/5331, own wallets, keeper owns the price", () => {
    const backend = processEnv(side, "backend");
    assert.equal(backend.BACKEND_PORT, "5330");
    assert.equal(backend.FRONTEND_ORIGIN, "http://localhost:5331");
    assert.equal(backend.PRICE_UPDATER, "off");
    assert.equal(backend.DEPLOYMENT_FILE, "/tmp/side/devnet.json");
    assert.match(backend.BACKEND_DATA_DIR ?? "", /\.run-side\/data$/);
    const frontend = processEnv(side, "frontend");
    assert.equal(frontend.VITE_BACKEND_URL, "http://localhost:5330");
    const labels = (JSON.parse(frontend.VITE_DEMO_WALLETS ?? "[]") as { label: string }[]).map(
      (w) => w.label,
    );
    assert.ok(labels.includes("UC9 buyer") && labels.includes("Borrower"));
  });

  void it("DM-ENV-01 fails: the main profile keeps the product ports and the backend's updater", () => {
    const backend = processEnv(main, "backend");
    assert.equal(backend.BACKEND_PORT, "8787");
    assert.equal(backend.PRICE_UPDATER, "on");
    const labels = (
      JSON.parse(processEnv(main, "frontend").VITE_DEMO_WALLETS ?? "[]") as { label: string }[]
    ).map((w) => w.label);
    assert.ok(!labels.some((l) => l.startsWith("UC")));
  });

  void it("DM-ENV-02 passes: the main profile's root .env keys", () => {
    const keys = rootEnvKeys(main);
    assert.equal(keys.VITE_BACKEND_URL, "http://localhost:8787");
    assert.match(keys.VITE_DEMO_WALLETS ?? "", /^'\[\{"label":"Borrower"/);
  });

  void it("DM-ENV-02 fails: the side profile never writes the root .env", () => {
    assert.throws(() => rootEnvKeys(side), /never writes/);
  });

  void it("DM-ENV-03 passes: shell lines survive quotes in values (round trip through sh)", () => {
    const lines = shellLines({ A: 'it\'s {"x": 1}', B: "" });
    const out = execFileSync("sh", ["-c", `${lines}\nprintf '%s|%s' "$A" "$B"`], {
      encoding: "utf8",
    });
    assert.equal(out, 'it\'s {"x": 1}|');
  });
});
