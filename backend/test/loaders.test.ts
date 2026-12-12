import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadDeployment } from "../src/deployment.js";
import { createLogger } from "../src/logger.js";
import { loadSdk } from "../src/sdk.js";
import { deployment } from "./fakes.js";

const fixtures = resolve(import.meta.dirname, "fixtures");
const logger = createLogger("silent");

describe("loadDeployment", () => {
  it("parses the INTERFACES.md section 2 file", () => {
    expect(loadDeployment(join(fixtures, "deployment.devnet.json"))).toEqual(deployment);
  });

  it("returns null when the file is absent", () => {
    expect(loadDeployment(join(fixtures, "nope.json"))).toBeNull();
  });

  it("keeps maxValidityMs, which the frontend needs to tell when an offer can still be filled", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    const withValidity = {
      ...deployment,
      params: { ...deployment.params, maxValidityMs: 600_000 },
    };
    writeFileSync(path, JSON.stringify(withValidity));
    expect(loadDeployment(path)?.params.maxValidityMs).toBe(600_000);
  });

  it("rejects a non-positive maxValidityMs", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    writeFileSync(
      path,
      JSON.stringify({ ...deployment, params: { ...deployment.params, maxValidityMs: 0 } }),
    );
    expect(() => loadDeployment(path)).toThrow(/invalid deployment/);
  });

  it("rejects a malformed file", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    writeFileSync(path, JSON.stringify({ ...deployment, yieldloan: { scriptHash: "zz" } }));
    expect(() => loadDeployment(path)).toThrow(/invalid deployment/);
  });
});

describe("loadSdk", () => {
  it("picks up decodePosition and faucet from the built SDK", async () => {
    const sdk = await loadSdk(join(fixtures, "sdk-dist"), logger);
    expect(typeof sdk.decodePosition).toBe("function");
    expect(typeof sdk.decodeSettings).toBe("function");
    expect(typeof sdk.faucet).toBe("function");
  });

  it("degrades to nulls when the SDK is not built", async () => {
    expect(await loadSdk(join(fixtures, "missing"), logger)).toEqual({
      decodePosition: null,
      decodeSettings: null,
      faucet: null,
    });
  });

  it("degrades when the SDK throws on import", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-sdk-"));
    writeFileSync(join(dir, "index.js"), "throw new Error('broken build');\n");
    expect(await loadSdk(dir, logger)).toEqual({
      decodePosition: null,
      decodeSettings: null,
      faucet: null,
    });
  });
});
