// Deployment files (INTERFACES.md 2) and the README table generated from them (DM-DEP-*); `npx tsx src/deployments.ts --check | --write`.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { ROOT } from "./config.js";

export type Network = "devnet" | "preview" | "preprod";
const NETWORKS: readonly Network[] = ["devnet", "preview", "preprod"];
/** The README lists the public networks; devnet files are throwaway and gitignored. */
export const PUBLIC_NETWORKS = ["preview"] as const;

export interface UtxoRef {
  txHash: string;
  outputIndex: number;
}

export interface AdminScript {
  scriptHash: string;
  rewardAddress: string;
  members: string[];
  threshold: number;
  referenceScript: UtxoRef;
}

export interface Deployment {
  version: 1;
  network: Network;
  deployedAt: string;
  dayMs: number;
  loan: { scriptHash: string; policyId: string; address: string; referenceScript: UtxoRef };
  stake: { template: { prefix: string; middle: string; suffix: string } };
  settings: { scriptHash: string; address: string; policyId: string; tokenName: string };
  price: {
    scriptHash: string;
    address: string;
    policyId: string;
    tokenName: string;
    applyDelayMs: number;
  };
  admin: AdminScript;
  /** The price record's own admin; absent in older files. */
  priceAdmin?: AdminScript;
  principal: { policyId: string; assetName: string; ticker: string; decimals: number };
  treasury: string;
  params: Record<string, unknown>;
}

export class DeploymentError extends Error {
  override name = "DeploymentError";
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const HASH28 = /^[0-9a-f]{56}$/;
const HASH32 = /^[0-9a-f]{64}$/;
const HEX = /^([0-9a-f]{2})*$/;

function at(v: unknown, path: string): unknown {
  let cur = v;
  for (const key of path.split(".")) cur = isObj(cur) ? cur[key] : undefined;
  return cur;
}

/** Checks a deployment file's shape (DM-DEP-01); the message names the first bad field. */
export function parseDeployment(raw: unknown, expect?: Network): Deployment {
  const bad = (path: string, why: string) => new DeploymentError(`deployment ${path}: ${why}`);
  const str = (path: string, re?: RegExp) => {
    const v = at(raw, path);
    if (typeof v !== "string" || v === "") throw bad(path, "missing");
    if (re !== undefined && !re.test(v)) throw bad(path, `malformed (${v})`);
  };
  const int = (path: string, min = 0) => {
    const v = at(raw, path);
    if (!Number.isInteger(v) || (v as number) < min) throw bad(path, "not a whole number");
  };
  const ref = (path: string) => {
    str(`${path}.txHash`, HASH32);
    int(`${path}.outputIndex`);
  };
  if (at(raw, "version") !== 1) throw bad("version", "must be 1");
  const network = at(raw, "network");
  if (!NETWORKS.includes(network as Network)) throw bad("network", `unknown (${String(network)})`);
  if (expect !== undefined && network !== expect)
    throw bad("network", `is ${String(network)}, expected ${expect}`);
  const addrPrefix = /^addr_test1[0-9a-z]+$/;
  str("deployedAt");
  int("dayMs", 1);
  for (const p of [
    "loan.scriptHash",
    "loan.policyId",
    "settings.scriptHash",
    "settings.policyId",
    "price.scriptHash",
    "price.policyId",
    "admin.scriptHash",
    "principal.policyId",
  ]) {
    str(p, HASH28);
  }
  if (at(raw, "loan.scriptHash") !== at(raw, "loan.policyId"))
    throw bad("loan.policyId", "must equal loan.scriptHash");
  for (const p of ["loan.address", "settings.address", "price.address", "treasury"])
    str(p, addrPrefix);
  str("admin.rewardAddress", /^stake_test1[0-9a-z]+$/);
  ref("loan.referenceScript");
  ref("admin.referenceScript");
  for (const p of ["stake.template.prefix", "stake.template.middle", "stake.template.suffix"]) {
    const v = at(raw, p);
    if (typeof v !== "string" || !HEX.test(v)) throw bad(p, "not hex");
  }
  for (const p of ["settings.tokenName", "price.tokenName", "principal.assetName"]) {
    const v = at(raw, p);
    if (typeof v !== "string" || !HEX.test(v) || v.length > 64) throw bad(p, "not a token name");
  }
  int("price.applyDelayMs");
  str("principal.ticker");
  int("principal.decimals");
  const admin = (key: string) => {
    str(`${key}.scriptHash`, HASH28);
    str(`${key}.rewardAddress`, /^stake_test1[0-9a-z]+$/);
    ref(`${key}.referenceScript`);
    const members = at(raw, `${key}.members`);
    if (
      !Array.isArray(members) ||
      members.length === 0 ||
      !members.every((m) => typeof m === "string" && HASH28.test(m))
    ) {
      throw bad(`${key}.members`, "not a list of key hashes");
    }
    int(`${key}.threshold`, 1);
    if ((at(raw, `${key}.threshold`) as number) > members.length)
      throw bad(`${key}.threshold`, "above the member count");
  };
  admin("admin");
  if (at(raw, "priceAdmin") !== undefined) admin("priceAdmin");
  if (!isObj(at(raw, "params"))) throw bad("params", "missing");
  return raw as Deployment;
}

export function readDeployment(file: string, expect?: Network): Deployment {
  if (!existsSync(file)) throw new DeploymentError(`no deployment file at ${file}: deploy first`);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new DeploymentError(`${file} is not JSON`);
  }
  return parseDeployment(json, expect);
}

const START = "<!-- deployments:start (generated by demo/src/deployments.ts; do not edit) -->";
const END = "<!-- deployments:end -->";

const code = (s: string) => `\`${s}\``;
const adminCell = (a: AdminScript) =>
  `${code(a.scriptHash)} (${String(a.threshold)} of ${String(a.members.length)})`;
const EXPLORER: Partial<Record<Network, string>> = {
  preview: "https://preview.cardanoscan.io/address/",
  preprod: "https://preprod.cardanoscan.io/address/",
};
/** An address linked to a public explorer where the network has one (DM-DEP-02). */
const explorerLink = (n: Network, address: string) => {
  const base = EXPLORER[n];
  return base === undefined ? code(address) : `[${code(address)}](${base}${address})`;
};

/** The README table: one row per item, one column per public network (DM-DEP-02). */
export function renderTable(deps: Partial<Record<Network, Deployment>>): string {
  const cols = PUBLIC_NETWORKS;
  const cell = (n: Network, pick: (d: Deployment) => string) => {
    const d = deps[n];
    return d === undefined ? "not deployed yet" : pick(d);
  };
  const rows: [string, (d: Deployment) => string][] = [
    ["Loan script hash = position token policy id", (d) => code(d.loan.scriptHash)],
    ["Loan script address (offers)", (d) => explorerLink(d.network, d.loan.address)],
    [
      "Loan reference script",
      (d) => code(`${d.loan.referenceScript.txHash}#${String(d.loan.referenceScript.outputIndex)}`),
    ],
    ["Settings script address", (d) => code(d.settings.address)],
    ["Settings NFT policy id", (d) => code(d.settings.policyId)],
    ["Price record script address", (d) => code(d.price.address)],
    ["Price record NFT policy id", (d) => code(d.price.policyId)],
    ["Admin script hash (M-of-N)", (d) => adminCell(d.admin)],
    [
      "Price admin script hash (M-of-N)",
      (d) => (d.priceAdmin === undefined ? "not in this deployment" : adminCell(d.priceAdmin)),
    ],
    [
      "Staking script of each position",
      () => "made per position from the template in the deployment file",
    ],
    ["Principal token", (d) => `${d.principal.ticker} ${code(d.principal.policyId)}`],
    ["Treasury", (d) => code(d.treasury)],
    ["Deployed", (d) => d.deployedAt.slice(0, 10)],
  ];
  const lines = [
    `| Item | ${cols.join(" | ")} |`,
    `|---|${cols.map(() => "---").join("|")}|`,
    ...rows.map(([label, pick]) => `| ${label} | ${cols.map((n) => cell(n, pick)).join(" | ")} |`),
  ];
  return [START, ...lines, END].join("\n");
}

/** The README with its table replaced; throws when the markers are missing. */
export function withTable(readme: string, table: string): string {
  const a = readme.indexOf(START);
  const b = readme.indexOf(END);
  if (a < 0 || b < a) throw new DeploymentError("README.md has no deployments markers");
  return readme.slice(0, a) + table + readme.slice(b + END.length);
}

export function readPublicDeployments(root = ROOT): Partial<Record<Network, Deployment>> {
  const out: Partial<Record<Network, Deployment>> = {};
  for (const n of PUBLIC_NETWORKS) {
    const file = resolve(root, "deployments", `${n}.json`);
    if (existsSync(file)) out[n] = readDeployment(file, n);
  }
  return out;
}

if (process.argv[1] === import.meta.filename) {
  const readmePath = resolve(ROOT, "README.md");
  const readme = readFileSync(readmePath, "utf8");
  const want = withTable(readme, renderTable(readPublicDeployments()));
  if (process.argv.includes("--write")) {
    writeFileSync(readmePath, want);
  } else if (want !== readme) {
    process.stderr.write(
      "README.md deployments table is out of date: run `npx tsx src/deployments.ts --write` in demo/\n",
    );
    process.exit(1);
  }
}
