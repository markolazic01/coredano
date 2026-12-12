// DM-CFG-*: the demo runs next to a live demo only through these rules.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ConfigError, demoConfig, MAIN_NAMESPACE, shellExports } from "./config.js";

void describe("demo config", () => {
  void it("DM-CFG-01 passes: the defaults are the product's ports and the live demo's wallets", () => {
    const c = demoConfig({});
    assert.equal(c.profile, "main");
    assert.equal(c.backendPort, 8787);
    assert.equal(c.frontendPort, 5173);
    assert.equal(c.backendUrl, "http://localhost:8787");
    assert.equal(c.walletNamespace, MAIN_NAMESPACE);
    assert.equal(c.devnet, "start-or-reuse");
    assert.equal(c.e2eWallets, false);
    assert.match(c.deploymentFile, /deployments\/devnet\.json$/);
    assert.equal(c.dayMs, 60_000);
  });

  void it("DM-CFG-01 fails: a non-number, an out-of-range or a shared port", () => {
    assert.throws(() => demoConfig({ DEMO_BACKEND_PORT: "80x" }), ConfigError);
    assert.throws(() => demoConfig({ DEMO_BACKEND_PORT: "80" }), /outside 1024/);
    assert.throws(() => demoConfig({ DEMO_FRONTEND_PORT: "70000" }), /outside/);
    assert.throws(
      () => demoConfig({ DEMO_BACKEND_PORT: "5340", DEMO_FRONTEND_PORT: "5340" }),
      /both want port 5340/,
    );
  });

  void it("DM-CFG-02 fails: a devnet port for the backend or the frontend", () => {
    for (const p of ["8080", "10000", "3001", "1337", "8090"]) {
      assert.throws(() => demoConfig({ DEMO_BACKEND_PORT: p }), /devnet port/);
      assert.throws(() => demoConfig({ DEMO_FRONTEND_PORT: p }), /devnet port/);
    }
  });

  void it("DM-CFG-03 passes: the side profile stays in 5300..5399 with its own wallets, attached", () => {
    const c = demoConfig({ DEMO_PROFILE: "side" });
    assert.deepEqual([c.backendPort, c.frontendPort], [5330, 5331]);
    assert.notEqual(c.walletNamespace, MAIN_NAMESPACE);
    assert.equal(c.devnet, "attach");
    assert.equal(c.e2eWallets, true);
    assert.match(c.runDir, /demo\/\.run-side$/);
    const custom = demoConfig({
      DEMO_PROFILE: "side",
      DEMO_BACKEND_PORT: "5340",
      DEMO_FRONTEND_PORT: "5341",
      DEMO_DEPLOYMENT: "/tmp/x/devnet.json",
      DEMO_WALLET_NAMESPACE: "run-7",
    });
    assert.equal(custom.frontendUrl, "http://localhost:5341");
    assert.equal(custom.deploymentFile, "/tmp/x/devnet.json");
    assert.equal(custom.walletNamespace, "run-7");
  });

  void it("DM-CFG-03 fails: side by side on a live port, with the live wallets, or starting a devnet", () => {
    assert.throws(() => demoConfig({ DEMO_PROFILE: "side", DEMO_BACKEND_PORT: "8787" }), /5300/);
    assert.throws(() => demoConfig({ DEMO_PROFILE: "side", DEMO_FRONTEND_PORT: "5173" }), /5300/);
    assert.throws(() => demoConfig({ DEMO_PROFILE: "side", DEMO_FRONTEND_PORT: "5400" }), /5300/);
    assert.throws(
      () => demoConfig({ DEMO_PROFILE: "side", DEMO_WALLET_NAMESPACE: MAIN_NAMESPACE }),
      /live demo's/,
    );
    assert.throws(
      () => demoConfig({ DEMO_PROFILE: "side", DEMO_DEVNET: "start-or-reuse" }),
      /never started/,
    );
    assert.throws(() => demoConfig({ DEMO_PROFILE: "staging" }), /main or side/);
    assert.throws(() => demoConfig({ DEMO_DEVNET: "restart" }), /attach or start-or-reuse/);
  });

  void it("DM-CFG-04 passes: shell exports are quoted plain values", () => {
    const out = shellExports(demoConfig({ DEMO_PROFILE: "side" }));
    assert.match(out, /^export DEMO_BACKEND_PORT='5330'$/m);
    assert.match(out, /^export DEMO_URL='http:\/\/localhost:5331'$/m);
    assert.match(out, /^export DEMO_DEVNET='attach'$/m);
  });

  void it("DM-CFG-04 fails: quotes, spaces or $ never reach the shell", () => {
    assert.throws(() => demoConfig({ DEMO_WALLET_NAMESPACE: "a'b" }), /characters/);
    assert.throws(() => demoConfig({ DEMO_DEPLOYMENT: "deploy ments/x.json" }), /characters/);
    assert.throws(() => demoConfig({ DEMO_CHAIN_URL: "http://x/$(rm)" }), /characters/);
    assert.throws(() => demoConfig({ DEMO_CHAIN_URL: "ftp://x" }), /not an http URL/);
  });

  void it("DM-CFG price: a fixed demo price is positive", () => {
    assert.equal(demoConfig({ DEMO_PRICE_USD: "0.45" }).priceUsd, 0.45);
    assert.equal(demoConfig({}).priceUsd, null);
    assert.throws(() => demoConfig({ DEMO_PRICE_USD: "0" }), /not a price/);
    assert.throws(() => demoConfig({ DEMO_PRICE_USD: "abc" }), /not a price/);
  });
});
