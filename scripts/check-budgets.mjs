// Execution budget and script size snapshot of the validators.
//
// Runs the representative success test of every redeemer (TESTS below), reads
// each one's mem / cpu from `aiken check`, and the compiled size of every
// validator from on-chain/plutus.json, then compares them with the committed
// snapshot on-chain/budgets.json. Fails when any value grew by more than 5%,
// or when the snapshot is stale: a value shrank by more than 5%, or a test or
// validator was added or removed. `--update` rewrites the snapshot.
//
//   node scripts/check-budgets.mjs [--update]

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const ROOT = new URL("../on-chain/", import.meta.url).pathname;
const SNAPSHOT = `${ROOT}budgets.json`;
const TOLERANCE = 0.05;

// One success test per redeemer, `module.{test}`.
const TESTS = {
  "yieldloan.mint Create": "yieldloan.{budget_create}",
  "yieldloan.mint ByPosition": "yieldloan.{budget_take_mint}",
  "yieldloan.spend Take": "yieldloan.{budget_take}",
  "yieldloan.spend Repay (proceeds kept)": "yieldloan.{budget_repay_proceeds}",
  "yieldloan.spend Repay (payout)": "yieldloan.{budget_repay_payout}",
  "yieldloan.spend Repay (repost)": "yieldloan.{budget_repay_repost}",
  "yieldloan.spend ClaimDefault (kept)": "yieldloan.{budget_claim_keep}",
  "yieldloan.spend ClaimDefault (payout)": "yieldloan.{budget_claim_payout}",
  "yieldloan.spend GiveNotice": "yieldloan.{budget_notice}",
  "yieldloan.spend SetPayouts": "yieldloan.{budget_payouts}",
  "yieldloan.spend Close": "yieldloan.{budget_close}",
  "stake.publish Certify (register)": "stake/tests/register.{sm_s01_create_registers_with_the_lender_token_minted}",
  "stake.publish Certify (vote)": "stake/tests/delegate.{sm_s03_the_borrower_changes_the_vote_later}",
  "stake.publish Certify (abstain at repay)": "stake/tests/delegate.{sm_s04_repay_resets_the_vote_to_abstain}",
  "stake.publish Certify (deregister)": "stake/tests/deregister.{sm_s09_close_of_an_offer_deregisters}",
  "stake.withdraw Withdraw (lender)": "stake/tests/withdraw.{sm_s06_the_lender_withdraws_with_the_treasury_share}",
  "stake.withdraw Withdraw (rewards_to)": "stake/tests/withdraw.{sm_s07_a_keeper_withdraws_to_rewards_to}",
  "price.mint Mint": "price/tests/price.{sm_pr01_launch_with_a_valid_record_passes}",
  "price.spend Propose": "price/tests/price.{sm_pr02_the_admin_proposes}",
  "price.spend Apply": "price/tests/price.{sm_pr02_the_admin_applies_at_next_apply}",
  "admin.withdraw": "price/tests/admin.{sm_pr03_two_of_three_with_two_members_passes}",
  "admin.publish": "price/tests/admin.{sm_pr03_registration_is_accepted}",
};

function measure() {
  const args = ["check", "--seed", "42", "--max-success", "0", "--exact-match", ...Object.values(TESTS).flatMap((t) => ["-m", t]), "."];
  const r = spawnSync("aiken", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
  const start = r.stdout.indexOf("{");
  if (r.status !== 0 || start < 0) {
    console.error(r.stdout, r.stderr);
    console.error("check-budgets: aiken check failed");
    process.exit(1);
  }
  const report = JSON.parse(r.stdout.slice(start));
  const units = new Map();
  for (const m of report.modules) for (const t of m.tests) if (t.status === "pass" && t.execution_units) units.set(`${m.name}.{${t.title}}`, t.execution_units);
  const budgets = {};
  for (const [label, test] of Object.entries(TESTS)) {
    const u = units.get(test);
    if (!u) {
      console.error(`check-budgets: test ${test} did not run or did not pass`);
      process.exit(1);
    }
    budgets[label] = { test, mem: u.mem, cpu: u.cpu };
  }
  const blueprint = JSON.parse(readFileSync(`${ROOT}plutus.json`, "utf8"));
  const sizes = {};
  for (const v of blueprint.validators) if (!v.title.endsWith(".else")) sizes[v.title] = v.compiledCode.length / 2;
  return { budgets, sizes };
}

const now = measure();
if (process.argv.includes("--update")) {
  writeFileSync(SNAPSHOT, JSON.stringify(now, null, 2) + "\n");
  console.log(`check-budgets: wrote ${Object.keys(now.budgets).length} budgets and ${Object.keys(now.sizes).length} sizes`);
  process.exit(0);
}

const snap = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
const errors = [];
function compare(what, label, was, is) {
  if (was === undefined) return errors.push(`${what} ${label}: not in the snapshot (stale)`);
  if (is === undefined) return errors.push(`${what} ${label}: in the snapshot but gone (stale)`);
  if (is > was * (1 + TOLERANCE)) errors.push(`${what} ${label}: grew ${pct(was, is)} (${was} -> ${is}), over 5%`);
  else if (is < was * (1 - TOLERANCE)) errors.push(`${what} ${label}: shrank ${pct(was, is)} (${was} -> ${is}); the snapshot is stale`);
}
const pct = (a, b) => `${(((b - a) / a) * 100).toFixed(1)}%`;
for (const label of new Set([...Object.keys(snap.budgets), ...Object.keys(now.budgets)])) {
  const was = snap.budgets[label];
  const is = now.budgets[label];
  if (was && is && was.test !== is.test) errors.push(`budget ${label}: the test changed (stale)`);
  for (const k of ["mem", "cpu"]) compare(`budget ${k}`, label, was?.[k], is?.[k]);
}
for (const title of new Set([...Object.keys(snap.sizes), ...Object.keys(now.sizes)])) compare("size", title, snap.sizes[title], now.sizes[title]);

if (errors.length > 0) {
  console.error(errors.join("\n"));
  console.error("check-budgets: failed. If the change is intended: node scripts/check-budgets.mjs --update, and commit on-chain/budgets.json");
  process.exit(1);
}
console.log(`check-budgets: ${Object.keys(now.budgets).length} budgets and ${Object.keys(now.sizes).length} script sizes within 5% of on-chain/budgets.json`);
