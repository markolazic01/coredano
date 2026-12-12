// Where the demo runs: chain, ports, deployment file, wallets. Every demo and e2e command
// reads this one function, so a second copy can run next to a live demo (INTERFACES.md
// section 8) by setting environment variables only:
//
//   DEMO_PROFILE=side   backend 5330, frontend 5331, own wallets, attach to the running devnet
//
// Rules (tests in config.test.ts, ids DM-CFG-*):
//   DM-CFG-01 ports are whole numbers in 1024..65535, backend and frontend differ
//   DM-CFG-02 no demo process binds a devnet port (8080, 10000, 3001, 1337, 8090)
//   DM-CFG-03 side by side: ports in 5300..5399, wallets not the live demo's, devnet attached
//   DM-CFG-04 values that reach a shell are plain (no quotes, spaces or `$`)
import { resolve } from "node:path";

export type Profile = "main" | "side";
/** `start-or-reuse`: `just demo` (starts a devnet if none is healthy). `attach`: never starts or stops one. */
export type DevnetMode = "start-or-reuse" | "attach";

export interface DemoConfig {
  profile: Profile;
  network: "devnet";
  chainUrl: string;
  adminUrl: string;
  backendPort: number;
  frontendPort: number;
  backendUrl: string;
  frontendUrl: string;
  deploymentFile: string;
  runDir: string;
  /** Wallet mnemonics are derived from `${namespace}:${label}`. */
  walletNamespace: string;
  devnet: DevnetMode;
  /** Add the per-spec e2e wallets to the frontend's wallet list. */
  e2eWallets: boolean;
  /** Fixed ADA price (USD) the demo publishes when the backend has none; null: use the updater. */
  priceUsd: number | null;
  /** What "a day" means for term presets on this network (INTERFACES.md section 6). */
  dayMs: number;
}

export const ROOT = resolve(import.meta.dirname, "..", "..");
/** The live demo's wallets (stage 1 and `just demo`): never used by a side-by-side run. */
export const MAIN_NAMESPACE = "yieldloan-demo";
export const SIDE_NAMESPACE = "yieldloan-side";
export const DEVNET_PORTS = [8080, 10000, 3001, 1337, 8090] as const;
export const SIDE_PORTS = { min: 5300, max: 5399 } as const;
export const DEVNET_DAY_MS = 60_000;

type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

const blank = (v: string | undefined): v is undefined => v === undefined || v.trim() === "";

function port(env: Env, key: string, fallback: number): number {
  const raw = env[key];
  if (blank(raw)) return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new ConfigError(`${key}=${raw} is not a port number`);
  const n = Number(raw);
  if (n < 1024 || n > 65_535) throw new ConfigError(`${key}=${raw} is outside 1024..65535`);
  return n;
}

const SHELL_SAFE = /^[A-Za-z0-9_./:@+,=-]*$/;

function plain(key: string, value: string): string {
  if (!SHELL_SAFE.test(value)) {
    throw new ConfigError(`${key} has characters the demo scripts do not accept: ${value}`);
  }
  return value;
}

function url(env: Env, key: string, fallback: string): string {
  const raw = blank(env[key]) ? fallback : (env[key] ?? fallback).trim();
  if (!/^https?:\/\/[^/\s]+/.test(raw)) throw new ConfigError(`${key}=${raw} is not an http URL`);
  return plain(key, raw.replace(/\/+$/, ""));
}

function price(env: Env): number | null {
  const raw = env.DEMO_PRICE_USD;
  if (blank(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new ConfigError(`DEMO_PRICE_USD=${raw} is not a price`);
  return n;
}

/** Reads the demo's configuration from the environment; throws ConfigError on any rule. */
export function demoConfig(env: Env = process.env): DemoConfig {
  const profileRaw = env.DEMO_PROFILE ?? "main";
  if (profileRaw !== "main" && profileRaw !== "side") {
    throw new ConfigError(`DEMO_PROFILE=${profileRaw}: use main or side`);
  }
  const profile: Profile = profileRaw;
  const side = profile === "side";

  const backendPort = port(env, "DEMO_BACKEND_PORT", side ? 5330 : 8787);
  const frontendPort = port(env, "DEMO_FRONTEND_PORT", side ? 5331 : 5173);
  if (backendPort === frontendPort) {
    throw new ConfigError(`the backend and the frontend both want port ${String(backendPort)}`);
  }
  for (const [name, p] of [
    ["DEMO_BACKEND_PORT", backendPort],
    ["DEMO_FRONTEND_PORT", frontendPort],
  ] as const) {
    if ((DEVNET_PORTS as readonly number[]).includes(p)) {
      throw new ConfigError(`${name}=${String(p)} is a devnet port`);
    }
    if (side && (p < SIDE_PORTS.min || p > SIDE_PORTS.max)) {
      throw new ConfigError(
        `${name}=${String(p)}: side by side, ports stay in ${String(SIDE_PORTS.min)}..${String(SIDE_PORTS.max)}`,
      );
    }
  }

  const walletNamespace = plain(
    "DEMO_WALLET_NAMESPACE",
    blank(env.DEMO_WALLET_NAMESPACE)
      ? side
        ? SIDE_NAMESPACE
        : MAIN_NAMESPACE
      : env.DEMO_WALLET_NAMESPACE.trim(),
  );
  if (side && walletNamespace === MAIN_NAMESPACE) {
    throw new ConfigError("side by side, the wallets must not be the live demo's (namespace)");
  }

  const devnetRaw = env.DEMO_DEVNET ?? (side ? "attach" : "start-or-reuse");
  if (devnetRaw !== "attach" && devnetRaw !== "start-or-reuse") {
    throw new ConfigError(`DEMO_DEVNET=${devnetRaw}: use attach or start-or-reuse`);
  }
  if (side && devnetRaw !== "attach") {
    throw new ConfigError("side by side, the devnet is attached, never started or stopped");
  }

  const deploymentFile = plain(
    "DEMO_DEPLOYMENT",
    resolve(ROOT, blank(env.DEMO_DEPLOYMENT) ? "deployments/devnet.json" : env.DEMO_DEPLOYMENT),
  );
  const runDir = plain(
    "DEMO_RUN_DIR",
    resolve(
      ROOT,
      blank(env.DEMO_RUN_DIR) ? (side ? "demo/.run-side" : "demo/.run") : env.DEMO_RUN_DIR,
    ),
  );

  return {
    profile,
    network: "devnet",
    chainUrl: url(env, "DEMO_CHAIN_URL", "http://localhost:8080/api/v1"),
    adminUrl: url(env, "DEMO_ADMIN_URL", "http://localhost:10000"),
    backendPort,
    frontendPort,
    backendUrl: `http://localhost:${String(backendPort)}`,
    frontendUrl: `http://localhost:${String(frontendPort)}`,
    deploymentFile,
    runDir,
    walletNamespace,
    devnet: devnetRaw,
    e2eWallets: blank(env.DEMO_E2E_WALLETS) ? side : env.DEMO_E2E_WALLETS === "1",
    priceUsd: price(env),
    dayMs: DEVNET_DAY_MS,
  };
}

/** `export KEY='value'` lines for the shell scripts (values are already shell-safe). */
export function shellExports(c: DemoConfig): string {
  const pairs: [string, string | number | boolean][] = [
    ["DEMO_PROFILE", c.profile],
    ["DEMO_CHAIN_URL", c.chainUrl],
    ["DEMO_ADMIN_URL", c.adminUrl],
    ["DEMO_BACKEND_PORT", c.backendPort],
    ["DEMO_FRONTEND_PORT", c.frontendPort],
    ["DEMO_BACKEND_URL", c.backendUrl],
    ["DEMO_URL", c.frontendUrl],
    ["DEMO_DEPLOYMENT", c.deploymentFile],
    ["DEMO_RUN_DIR", c.runDir],
    ["DEMO_WALLET_NAMESPACE", c.walletNamespace],
    ["DEMO_DEVNET", c.devnet],
    ["DEMO_E2E_WALLETS", c.e2eWallets ? "1" : "0"],
  ];
  return pairs.map(([k, v]) => `export ${k}='${plain(k, String(v))}'`).join("\n");
}

// `npx tsx src/config.ts --shell`: what scripts/up.sh evals.
if (process.argv[1] === import.meta.filename) {
  try {
    const config = demoConfig();
    process.stdout.write(
      process.argv.includes("--shell")
        ? `${shellExports(config)}\n`
        : `${JSON.stringify(config, null, 2)}\n`,
    );
  } catch (err) {
    process.stderr.write(`demo config: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(2);
  }
}
