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

  it("rejects a stage 1 file (no version, no loan section)", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    const stage1: Record<string, unknown> = { ...deployment, yieldloan: deployment.loan };
    delete stage1.version;
    delete stage1.loan;
    writeFileSync(path, JSON.stringify(stage1));
    expect(() => loadDeployment(path)).toThrow(/invalid deployment/);
  });

  it("rejects a non-positive maxValidityMs, a treasury share above 20% or a notice under a minute", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    for (const params of [
      { ...deployment.params, maxValidityMs: 0 },
      { ...deployment.params, treasuryShareBps: 10_001 },
      { ...deployment.params, treasuryShareBps: 2_001 },
      { ...deployment.params, noticeMs: 59_999 },
    ]) {
      writeFileSync(path, JSON.stringify({ ...deployment, params }));
      expect(() => loadDeployment(path)).toThrow(/invalid deployment/);
    }
  });

  it("reads the price record's own admin when present (review 2); older files have none", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    const priceAdmin = { ...deployment.admin, members: ["cd".repeat(28)] };
    writeFileSync(path, JSON.stringify({ ...deployment, priceAdmin }));
    expect(loadDeployment(path)?.priceAdmin).toEqual(priceAdmin);
    writeFileSync(path, JSON.stringify({ ...deployment, priceAdmin: { members: [] } }));
    expect(() => loadDeployment(path)).toThrow(/invalid deployment/);
    expect(loadDeployment(join(fixtures, "deployment.devnet.json"))?.priceAdmin).toBeUndefined();
  });

  it("accepts preview, the third network", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "preview.json");
    writeFileSync(path, JSON.stringify({ ...deployment, network: "preview" }));
    expect(loadDeployment(path)?.network).toBe("preview");
  });

  it("rejects a malformed file", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-"));
    const path = join(dir, "devnet.json");
    writeFileSync(path, JSON.stringify({ ...deployment, loan: { scriptHash: "zz" } }));
    expect(() => loadDeployment(path)).toThrow(/invalid deployment/);
  });
});

describe("loadSdk", () => {
  it("picks up decodePosition and openFaucet from the built SDK", async () => {
    const sdk = await loadSdk(join(fixtures, "sdk-dist"), logger);
    expect(typeof sdk.decodePosition).toBe("function");
    expect(typeof sdk.decodeSettings).toBe("function");
    expect(typeof sdk.openFaucet).toBe("function");
  });

  it("degrades to nulls when the SDK is not built", async () => {
    expect(await loadSdk(join(fixtures, "missing"), logger)).toEqual({
      decodePosition: null,
      decodeSettings: null,
      openFaucet: null,
      connect: null,
    });
  });

  it("degrades when the SDK throws on import", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-sdk-"));
    writeFileSync(join(dir, "index.js"), "throw new Error('broken build');\n");
    expect(await loadSdk(dir, logger)).toEqual({
      decodePosition: null,
      decodeSettings: null,
      openFaucet: null,
      connect: null,
    });
  });
});
