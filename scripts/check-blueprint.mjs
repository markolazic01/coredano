// Checks the CIP-57 blueprint that the off-chain code binds to.
// See docs/v1/INTERFACES.md, section 1 (validator titles and parameters).
import { readFileSync } from "node:fs";

const MAX_SCRIPT_BYTES = 12 * 1024;
const REQUIRED = [
  "yieldloan.yieldloan.spend",
  "yieldloan.yieldloan.mint",
  "stake.stake.publish",
  "stake.stake.withdraw",
  "price.price.spend",
  "price.price.mint",
  "settings.settings.spend",
  "settings.settings.mint",
  "admin.admin.withdraw",
  "admin.admin.publish",
];
// Parameter order is part of the interface: the loan validator cuts the stake
// script's hash template around `loan_policy` and `position_id`.
const PARAMS = {
  "yieldloan.yieldloan.mint": ["settings_policy", "settings_token_name", "stake_template"],
  "stake.stake.publish": ["settings_policy", "settings_token_name", "loan_policy", "position_id"],
  "price.price.mint": ["seed", "admin", "token_name", "apply_delay_ms"],
  "settings.settings.mint": ["seed", "admin", "token_name", "apply_delay_ms"],
  "admin.admin.withdraw": ["members", "threshold"],
};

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
for (const [title, names] of Object.entries(PARAMS)) {
  const got = (byTitle.get(title)?.parameters ?? []).map((p) => p.title);
  if (got.join(",") !== names.join(",")) errors.push(`${title} parameters are (${got.join(", ")}), want (${names.join(", ")})`);
}
if (!blueprint.definitions["cardano/address/Credential"]) errors.push("LoanTerms must use cardano/address/Credential");

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
