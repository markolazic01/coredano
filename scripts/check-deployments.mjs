// Deployed scripts match the code: for every deployments/*.json, apply the
// deployment's own parameters to the freshly built on-chain/plutus.json and
// compare the script hashes and the stake template with what the deployment
// records. A deployment made from an older build is reported as behind, never
// rewritten. Needs the built SDK (off-chain/dist), which root `just check`
// builds first.
//
// Settings and the price record take the deployer's seed UTxO as a parameter,
// which no deployment file records, so their hashes cannot be recomputed here;
// they are listed as unverified.
//
//   node scripts/check-deployments.mjs [deployments/<name>.json ...]

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../", import.meta.url).pathname;
const SDK = join(ROOT, "off-chain/dist/index.js");
if (!existsSync(SDK)) {
  console.error("check-deployments: off-chain/dist is missing; build the SDK first (just -f off-chain/Justfile build)");
  process.exit(1);
}
const { adminParams, applyParams, compiledCode, loanParams, stakeTemplateOf, TITLES } = await import(SDK);

const blueprint = JSON.parse(readFileSync(join(ROOT, "on-chain/plutus.json"), "utf8"));
const files = process.argv.slice(2).length > 0 ? process.argv.slice(2) : readdirSync(join(ROOT, "deployments")).filter((f) => f.endsWith(".json")).map((f) => join(ROOT, "deployments", f));

let behind = 0;
for (const file of files) {
  const d = JSON.parse(readFileSync(file, "utf8"));
  const name = file.replace(/.*\//, "");
  const problems = [];
  const same = (what, deployed, built) => {
    if (deployed !== built) problems.push(`${what}: deployed ${deployed}, the current build gives ${built}`);
  };
  for (const key of ["admin", "priceAdmin"]) {
    const a = d[key];
    same(`${key} script hash`, a.scriptHash, applyParams(compiledCode(blueprint, TITLES.admin), adminParams(a.members, a.threshold)).hash);
  }
  const settingsNft = { policyId: d.settings.policyId, assetName: d.settings.tokenName };
  const template = stakeTemplateOf(blueprint, settingsNft);
  for (const part of ["prefix", "middle", "suffix"]) same(`stake template ${part}`, d.stake.template[part], template[part]);
  same("loan script hash", d.loan.scriptHash, applyParams(compiledCode(blueprint, TITLES.loan), loanParams(settingsNft, d.stake.template)).hash);
  same("loan policy id", d.loan.policyId, d.loan.scriptHash);
  if (problems.length > 0) {
    behind++;
    console.error(`✗ ${name} (deployed ${d.deployedAt}) is behind the code:\n  ${problems.join("\n  ")}`);
  } else console.log(`✓ ${name}: admin, price admin, stake template and loan script match the build (settings, price: unverified, no seed recorded)`);
}
if (behind > 0) {
  console.error(`check-deployments: ${behind} deployment(s) behind the code. Redeploy, or fix the code; never edit a deployment file by hand.`);
  process.exit(1);
}
