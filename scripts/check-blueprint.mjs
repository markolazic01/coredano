// Checks the CIP-57 blueprint that the off-chain code binds to.
// See docs/stage1/INTERFACES.md, section 1.
import { readFileSync } from "node:fs";

const MAX_SCRIPT_BYTES = 12 * 1024;
const REQUIRED = [
  "yieldloan.yieldloan.spend",
  "yieldloan.yieldloan.mint",
  "settings.settings.spend",
  "settings.settings.mint",
];

const path = new URL("../blueprint/plutus.json", import.meta.url);
const blueprint = JSON.parse(readFileSync(path, "utf8"));
const byTitle = new Map(blueprint.validators.map((v) => [v.title, v]));

const errors = [];
for (const title of REQUIRED) {
  const validator = byTitle.get(title);
  if (!validator) {
    errors.push(`missing validator ${title}`);
    continue;
  }
  const bytes = validator.compiledCode.length / 2;
  console.log(`${title}: ${bytes} bytes, hash ${validator.hash}`);
  if (bytes > MAX_SCRIPT_BYTES) errors.push(`${title} is ${bytes} bytes, over ${MAX_SCRIPT_BYTES}`);
}
if (!blueprint.definitions["cardano/address/Credential"]) errors.push("LoanTerms must use cardano/address/Credential");

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
