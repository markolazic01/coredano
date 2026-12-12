// The side-by-side price keeper (`DEMO_PROFILE=side`, the backend's updater off): keeps the
// price record fresh and applies `<runDir>/price-target.json`, which the e2e specs and
// `just -f demo/Justfile price <usd>` write. Every price write goes through this one process.
//
//   npx tsx src/price-keeper.ts            # loop (started by scripts/up.sh in the side profile)
//   npx tsx src/price-keeper.ts set 0.52   # write a target and exit
//   npx tsx src/price-keeper.ts stale      # ask for a stale record (EC-01); `fresh` lifts it
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { publishPrice } from "./act.js";
import { api } from "./api.js";
import { devnetProvider } from "./chain.js";
import { demoConfig, type DemoConfig } from "./config.js";
import { readDeployment } from "./deployments.js";
import { keeperAction, parseTarget, type KeeperTarget } from "./price.js";
import { loadSdk } from "./sdk.js";

const EVERY_MS = 5_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const targetFile = (c: Pick<DemoConfig, "runDir">) => resolve(c.runDir, "price-target.json");

export function readTarget(c: Pick<DemoConfig, "runDir">): KeeperTarget {
  const file = targetFile(c);
  if (!existsSync(file)) return { usd: null, stale: false };
  try {
    return parseTarget(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return { usd: null, stale: false };
  }
}

export function writeTarget(c: Pick<DemoConfig, "runDir">, t: KeeperTarget): void {
  mkdirSync(c.runDir, { recursive: true });
  writeFileSync(targetFile(c), JSON.stringify(t));
}

async function loop(c: DemoConfig): Promise<never> {
  const deployment = readDeployment(c.deploymentFile, "devnet");
  const deps = { sdk: await loadSdk(c), provider: devnetProvider(c), deployment };
  const client = api(c.backendUrl);
  for (;;) {
    try {
      const action = keeperAction(
        await client.price(),
        Date.now(),
        readTarget(c),
        deployment.principal.decimals,
      );
      if (action.kind !== "none") {
        const tx = await publishPrice(deps, action.record);
        process.stdout.write(
          `${new Date().toISOString()} ${action.kind} ${String(action.record.num)}/${String(action.record.den)} as of ${String(action.record.asOf)} ${tx}\n`,
        );
      }
    } catch (err) {
      process.stdout.write(
        `${new Date().toISOString()} price keeper: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
    await sleep(EVERY_MS);
  }
}

if (process.argv[1] === import.meta.filename) {
  const c = demoConfig();
  const [cmd, arg] = process.argv.slice(2);
  const current = readTarget(c);
  if (cmd === "set" && arg !== undefined)
    writeTarget(c, { usd: Number(arg), stale: current.stale });
  else if (cmd === "stale") writeTarget(c, { ...current, stale: true });
  else if (cmd === "fresh") writeTarget(c, { ...current, stale: false });
  else if (cmd === undefined) await loop(c);
  else {
    process.stderr.write("usage: price-keeper.ts [set <usd> | stale | fresh]\n");
    process.exit(2);
  }
}
