// DM-SDK-*: the demo binds the frozen SDK API or says exactly what is missing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { demoConfig } from "./config.js";
import { applyChainEnv, bindSdk, SDK_FUNCTIONS, SdkMissing } from "./sdk.js";

const fn = () => Promise.resolve();
const full = Object.fromEntries(SDK_FUNCTIONS.map((n) => [n, fn]));

void describe("SDK seam", () => {
  void it("DM-SDK-01 passes: functions spread over both entry points bind", () => {
    const [first, ...rest] = SDK_FUNCTIONS;
    const browser = { [first ?? ""]: fn };
    const node = Object.fromEntries(rest.map((n) => [n, fn]));
    assert.equal(typeof bindSdk([browser, node]).buildCreate, "function");
    assert.equal(typeof bindSdk([full]).faucet, "function");
  });

  void it("DM-SDK-01 fails: a missing or non-function export is named", () => {
    const noRepay = Object.fromEntries(Object.entries(full).filter(([k]) => k !== "buildRepay"));
    assert.throws(
      () => bindSdk([noRepay]),
      (e: unknown) => e instanceof SdkMissing && /lacks buildRepay\b/.test(e.message),
    );
    assert.throws(() => bindSdk([{ ...full, faucet: "x" }]), /lacks faucet/);
    assert.throws(() => bindSdk([null, 3]), /lacks buildCreate, buildTake/);
  });
});

void describe("SDK chain env", () => {
  const c = demoConfig({
    DEMO_PROFILE: "side",
    DEMO_DEPLOYMENT: "deployments/devnet-v1.json",
  });

  void it("DM-SDK-02 passes: blank chain keys get the demo's devnet and deployment file", () => {
    const env: Record<string, string | undefined> = { CARDANO_NETWORK: "", INDEXER_URL: " " };
    applyChainEnv(c, env);
    assert.equal(env.CARDANO_NETWORK, "devnet");
    assert.equal(env.INDEXER_URL, "http://localhost:8080/api/v1/");
    assert.equal(env.YACI_ADMIN_URL, "http://localhost:10000");
    assert.equal(env.DEPLOYMENT_FILE, c.deploymentFile);
  });

  void it("DM-SDK-02 fails: a key the caller already set is never overwritten", () => {
    const env: Record<string, string | undefined> = {
      CARDANO_NETWORK: "devnet",
      INDEXER_URL: "http://localhost:9999/api/v1/",
    };
    applyChainEnv(c, env);
    assert.equal(env.INDEXER_URL, "http://localhost:9999/api/v1/");
  });
});
