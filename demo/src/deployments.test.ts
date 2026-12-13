// DM-DEP-*: deployment files are checked, and the README table is generated from them.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DeploymentError,
  parseDeployment,
  readDeployment,
  readPublicDeployments,
  renderTable,
  withTable,
  type Deployment,
} from "./deployments.js";
import { h28, sampleDeployment } from "./fixtures.js";

const set = (d: Deployment, path: string, value: unknown): unknown => {
  const copy = JSON.parse(JSON.stringify(d)) as Record<string, unknown>;
  const keys = path.split(".");
  let cur = copy;
  for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  cur[keys.at(-1) ?? ""] = value;
  return copy;
};

void describe("deployment files", () => {
  void it("DM-DEP-01 passes: the INTERFACES.md section 2 shape", () => {
    assert.equal(parseDeployment(sampleDeployment()).network, "preprod");
    assert.equal(parseDeployment(sampleDeployment("devnet"), "devnet").dayMs, 60_000);
  });

  void it("DM-DEP-01 fails: each malformed field is named", () => {
    const d = sampleDeployment();
    const cases: [string, unknown, RegExp][] = [
      ["version", 2, /version/],
      ["network", "mainnet", /network/],
      ["loan.scriptHash", "abc", /loan.scriptHash/],
      ["loan.policyId", h28("9"), /must equal/],
      ["loan.address", "addr1mainnet", /loan.address/],
      ["loan.referenceScript.txHash", "zz", /referenceScript/],
      ["stake.template.middle", "xyz", /not hex/],
      ["price.tokenName", "abc", /token name/],
      ["admin.members", [], /members/],
      ["admin.threshold", 2, /above the member count/],
      ["principal.decimals", -1, /whole number/],
      ["params", null, /params/],
    ];
    for (const [path, value, why] of cases) {
      assert.throws(() => parseDeployment(set(d, path, value)), why, path);
    }
    assert.throws(() => parseDeployment(d, "preview"), /expected preview/);
  });

  void it("DM-DEP-03 the price record's own admin is checked when present (review 2)", () => {
    const d = sampleDeployment();
    const priceAdmin = { ...d.admin, members: [h28("c")] };
    const withPriceAdmin = { ...d, priceAdmin };
    assert.deepEqual(parseDeployment(withPriceAdmin).priceAdmin, priceAdmin);
    assert.equal(parseDeployment(d).priceAdmin, undefined);
    const cases: [string, unknown, RegExp][] = [
      ["priceAdmin.members", [], /priceAdmin.members/],
      ["priceAdmin.threshold", 2, /above the member count/],
      ["priceAdmin.scriptHash", "abc", /priceAdmin.scriptHash/],
    ];
    for (const [path, value, why] of cases) {
      assert.throws(() => parseDeployment(set(withPriceAdmin, path, value)), why, path);
    }
  });

  void it("DM-DEP-01 fails: a missing or non-JSON file says what to do", () => {
    const dir = mkdtempSync(join(tmpdir(), "dep-"));
    assert.throws(() => readDeployment(join(dir, "none.json")), /deploy first/);
    writeFileSync(join(dir, "bad.json"), "{");
    assert.throws(() => readDeployment(join(dir, "bad.json")), DeploymentError);
  });

  void it("DM-DEP-02 passes: the table shows each public network, or says it is not deployed", () => {
    const table = renderTable({ preview: sampleDeployment("preview") });
    assert.match(table, /\| Item \| preview \|\n/);
    assert.match(table, /\| Loan script hash = position token policy id \| `1{56}` \|/);
    assert.match(table, /\(1 of 1\)/);
    assert.match(
      table,
      /\| Loan script address \(offers\) \| \[`addr_test1wloan`\]\(https:\/\/preview\.cardanoscan\.io\/address\/addr_test1wloan\) \|/,
    );
    assert.match(table, /\| Settings script address \| `addr_test1wsettings` \|/);
    assert.match(table, /\| Price record script address \| `addr_test1wprice` \|/);
    assert.match(table, /\| Price admin script hash \(M-of-N\) \| not in this deployment \|/);
    const withPriceAdmin = renderTable({
      preview: { ...sampleDeployment("preview"), priceAdmin: sampleDeployment().admin },
    });
    assert.match(withPriceAdmin, /\| Price admin script hash \(M-of-N\) \| `6{56}` \(1 of 1\) \|/);
    assert.match(table, /\| Staking script of each position \| made per position/);
    assert.match(
      renderTable({}),
      /\| Loan script hash = position token policy id \| not deployed yet \|/,
    );
    const readme = `# x\n\n${renderTable({})}\n\nafter\n`;
    const updated = withTable(readme, table);
    assert.ok(updated.includes(table) && updated.endsWith("\n\nafter\n"));
    assert.equal(withTable(updated, table), updated);
  });

  void it("DM-DEP-02 fails: a README without the markers, or a stale table, is caught", () => {
    assert.throws(() => withTable("# no markers", renderTable({})), /markers/);
    const stale = `# x\n${renderTable({})}\n`;
    assert.notEqual(withTable(stale, renderTable({ preview: sampleDeployment("preview") })), stale);
  });

  void it("DM-DEP-02 reads only public networks from deployments/", () => {
    const root = mkdtempSync(join(tmpdir(), "root-"));
    mkdirSync(join(root, "deployments"));
    writeFileSync(
      join(root, "deployments", "devnet.json"),
      JSON.stringify(sampleDeployment("devnet")),
    );
    writeFileSync(
      join(root, "deployments", "preview.json"),
      JSON.stringify(sampleDeployment("preview")),
    );
    writeFileSync(
      join(root, "deployments", "preprod.json"),
      JSON.stringify(sampleDeployment("preprod")),
    );
    assert.deepEqual(Object.keys(readPublicDeployments(root)), ["preview"]);
    writeFileSync(
      join(root, "deployments", "preview.json"),
      JSON.stringify(sampleDeployment("preprod")),
    );
    assert.throws(() => readPublicDeployments(root), /expected preview/);
  });
});
