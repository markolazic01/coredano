// The environment each demo process gets (INTERFACES.md section 7), computed from the demo
// config. The main profile also writes it into the root .env, as stage 1 did; the side
// profile never touches .env and passes everything to its own processes (DM-ENV-*).
//
//   npx tsx src/env.ts                 # main: write the root .env keys
//   npx tsx src/env.ts --shell <role>  # print `export K='v'` lines for backend | frontend | deploy
import { resolve } from "node:path";

import { demoConfig, ROOT, type DemoConfig } from "./config.js";
import { quoted, setEnvKeys } from "./env-file.js";
import { allWallets, viteDemoWallets } from "./wallets.js";

export type Role = "backend" | "frontend" | "deploy";

/** Keys per process. Values are strings; the frontend's wallet list is JSON. */
export function processEnv(c: DemoConfig, role: Role): Record<string, string> {
  const chain = {
    CARDANO_NETWORK: "devnet",
    INDEXER_URL: `${c.chainUrl}/`,
    YACI_ADMIN_URL: c.adminUrl,
    BLOCKFROST_PROJECT_ID: "",
    // INTERFACES.md interface request (docs/v1/status/demo.md): where the deployment file is.
    DEPLOYMENT_FILE: c.deploymentFile,
  };
  switch (role) {
    case "deploy":
      return chain;
    case "backend":
      return {
        ...chain,
        BACKEND_PORT: String(c.backendPort),
        FRONTEND_ORIGIN: c.frontendUrl,
        BACKEND_DATA_DIR: resolve(c.runDir, "data"),
        // Epochs are a minute long, so rewards are worth re-reading often.
        REWARDS_REFRESH_MS: "20000",
        // Side by side, the demo's keeper owns the price record (price-keeper.ts).
        PRICE_UPDATER: c.profile === "side" ? "off" : "on",
        ...(c.priceUsd === null ? {} : { PRICE_FIXED_USD: String(c.priceUsd) }),
      };
    case "frontend":
      return {
        VITE_NETWORK: "devnet",
        VITE_BACKEND_URL: c.backendUrl,
        VITE_API_MOCKS: "",
        VITE_DEMO_WALLETS: viteDemoWallets(allWallets(c.walletNamespace, c.e2eWallets)),
      };
  }
}

const shellQuote = (v: string) => `'${v.replace(/'/g, `'"'"'`)}'`;

export const shellLines = (env: Record<string, string>): string =>
  Object.entries(env)
    .map(([k, v]) => `export ${k}=${shellQuote(v)}`)
    .join("\n");

/** The root .env keys of the main profile (stage 1 behaviour, now with the v1 keys). */
export function rootEnvKeys(c: DemoConfig): Record<string, string> {
  if (c.profile !== "main") throw new Error("the side profile never writes the root .env");
  const backend = processEnv(c, "backend");
  const frontend = processEnv(c, "frontend");
  return {
    CARDANO_NETWORK: "devnet",
    VITE_NETWORK: "devnet",
    VITE_BACKEND_URL: frontend.VITE_BACKEND_URL ?? "",
    FRONTEND_ORIGIN: backend.FRONTEND_ORIGIN ?? "",
    VITE_DEMO_WALLETS: quoted(frontend.VITE_DEMO_WALLETS ?? "[]"),
    REWARDS_REFRESH_MS: "20000",
    PRICE_UPDATER: "on",
  };
}

if (process.argv[1] === import.meta.filename) {
  const c = demoConfig();
  const i = process.argv.indexOf("--shell");
  if (i >= 0) {
    const role = process.argv[i + 1];
    if (role !== "backend" && role !== "frontend" && role !== "deploy") {
      process.stderr.write("usage: env.ts --shell backend|frontend|deploy\n");
      process.exit(2);
    }
    process.stdout.write(`${shellLines(processEnv(c, role))}\n`);
  } else {
    setEnvKeys(resolve(ROOT, ".env"), rootEnvKeys(c));
  }
}
