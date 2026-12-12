// The faucet end to end on the running devnet: the backend's routes, the real SDK faucet wallet
// (a fresh FAUCET_MNEMONIC), a fresh recipient. Needs CARDANO_NETWORK=devnet, INDEXER_URL,
// YACI_ADMIN_URL and DEPLOYMENT_FILE in the process env, and the deployment's DEPLOYER_MNEMONIC
// (process env or off-chain/.env): it mints the fresh faucet's tUSDC refill. It writes to the
// devnet only through Yaci's top-up API and the faucet's own transactions.
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { bech32 } from "@scure/base";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadDeployment } from "../src/deployment.js";
import { FaucetLedger } from "../src/faucet/ledger.js";
import { FaucetService } from "../src/faucet/service.js";
import { createLogger } from "../src/logger.js";
import { loadSdk } from "../src/sdk.js";
import { makeApp } from "../test/helpers.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const indexer = process.env.INDEXER_URL ?? "";
const ready =
  process.env.CARDANO_NETWORK === "devnet" &&
  indexer !== "" &&
  (process.env.YACI_ADMIN_URL ?? "") !== "" &&
  (process.env.DEPLOYMENT_FILE ?? "") !== "";

/** A fresh enterprise key address nobody holds: the faucet's recipient. */
const freshAddress = () =>
  bech32.encode("addr_test", bech32.toWords(Uint8Array.from([0x60, ...randomBytes(28)])), 200);

async function holdings(address: string, unit: string) {
  const res = await fetch(`${indexer.replace(/\/$/, "")}/addresses/${address}/utxos?count=100`);
  const utxos = res.ok
    ? ((await res.json()) as { amount: { unit: string; quantity: string }[] }[])
    : [];
  const sum = (u: string) =>
    utxos
      .flatMap((x) => x.amount)
      .reduce((s, a) => (a.unit === u ? s + BigInt(a.quantity) : s), 0n);
  return { lovelace: sum("lovelace"), usdc: sum(unit) };
}

describe.skipIf(!ready)("faucet on the devnet", () => {
  it("claims 500 tUSDC and 1,000 tADA for a fresh address, then refuses a second claim", async () => {
    const node = (await import(resolve(REPO, "off-chain", "dist", "node.js"))) as {
      newMnemonic: () => string;
    };
    // A fresh faucet wallet: it starts empty, so this also covers the devnet's self top-up and
    // the deployer's tUSDC refill.
    process.env.FAUCET_MNEMONIC = node.newMnemonic();
    const logger = createLogger("silent");
    const sdk = await loadSdk(resolve(REPO, "off-chain", "dist"), logger);
    expect(sdk.openFaucet).not.toBeNull();
    const deployment = loadDeployment(resolve(REPO, process.env.DEPLOYMENT_FILE ?? ""));
    expect(deployment?.network).toBe("devnet");
    const faucet = new FaucetService({
      network: "devnet",
      config: {
        usdcWhole: 500n,
        adaLovelace: 1_000_000_000n,
        cooldownMs: 60_000,
        claimsPerIp: 5,
        keyed: true,
      },
      ledger: new FaucetLedger(),
      deployment: () => deployment,
      open: sdk.openFaucet,
      now: () => Date.now(),
      logger,
    });
    const app: ReturnType<typeof createApp> = makeApp({ faucet }).app;
    const to = freshAddress();
    const unit = `${deployment?.principal.policyId ?? ""}${deployment?.principal.assetName ?? ""}`;
    const claim = (asset: string) =>
      app.request("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: to, asset }),
      });

    const usdc = await claim("usdc");
    expect(usdc.status, await usdc.clone().text()).toBe(200);
    const ada = await claim("ada");
    expect(ada.status, await ada.clone().text()).toBe(200);

    const got = await holdings(to, unit);
    expect(got.usdc).toBe(500_000_000n);
    // 1,000 tADA plus the min-ADA that came with the tUSDC.
    expect(got.lovelace).toBeGreaterThanOrEqual(1_000_000_000n);

    expect((await claim("usdc")).status).toBe(429);
    const status = (await (await app.request(`/api/faucet?address=${to}`)).json()) as {
      usdc: { nextClaimAt: number | null };
    };
    expect(status.usdc.nextClaimAt).toBeGreaterThan(Date.now());
  });
});
