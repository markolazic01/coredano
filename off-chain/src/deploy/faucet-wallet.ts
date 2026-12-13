// Node-only: the test-funds faucet wallet (FAUCET_MNEMONIC). It never mints: the deployer
// pre-funds it with tUSDC (`fund-faucet`, and once after `deploy`), so the tUSDC policy stays
// "signed by the deployer" and the key a backend holds can only give away what it was given.
// tADA: on a devnet it tops itself up from Yaci's faucet; on preview / preprod it sends only what
// its owner funded it with. It refuses to run on anything but a test network.
import { deserializeAddress, output, type UTxO } from "@meshsdk/core";

import type { Deployment } from "../yieldloan/types.js";
import { connectWallet, fundOnDevnet, submit, type Deployer } from "./deploy.js";
import { loadEnv, type Env } from "./env.js";
import { faucet, type FaucetAmounts } from "./faucet.js";

/** The only networks a faucet may run on. Mainnet is never one of them. */
export const FAUCET_NETWORKS = ["devnet", "preview", "preprod"] as const;

/** On a devnet, the deployer mints this much tUSDC (base units) to an empty faucet wallet. */
export const DEVNET_USDC_REFILL = 1_000_000_000_000n;

/** Lovelace the faucet keeps for fees and the min-ADA of its outputs when it sends tADA. */
export const FAUCET_FEE_RESERVE = 3_000_000n;

/** Throws unless `network` is a test network (FAU-NET). */
export function assertTestNetwork(network: string): void {
  if (!(FAUCET_NETWORKS as readonly string[]).includes(network)) {
    throw new Error(`the faucet runs only on devnet, preview and preprod, not ${network}`);
  }
}

/** Throws unless `address` is a test-network (network id 0) payment address (FAU-ADDR). */
export function assertTestAddress(address: string): void {
  const ok = (() => {
    if (!address.startsWith("addr_test1")) return false;
    try {
      return deserializeAddress(address).pubKeyHash !== "";
    } catch {
      return false;
    }
  })();
  if (!ok) throw new Error(`not a test-network payment address: ${address.slice(0, 20)}`);
}

export interface FaucetBalance {
  lovelace: bigint;
  /** tUSDC, base units. */
  usdc: bigint;
}

export interface FaucetWallet {
  address: string;
  balance(): Promise<FaucetBalance>;
  /** Sends tUSDC and / or lovelace to a test address; resolves once the indexer sees it. */
  send(address: string, amounts: FaucetAmounts): Promise<string>;
}

export function balanceOf(utxos: UTxO[], unit: string): FaucetBalance {
  let lovelace = 0n;
  let usdc = 0n;
  for (const u of utxos) {
    for (const a of u.output.amount) {
      if (a.unit === "lovelace") lovelace += BigInt(a.quantity);
      else if (a.unit === unit) usdc += BigInt(a.quantity);
    }
  }
  return { lovelace, usdc };
}

export interface FaucetDeps {
  /** Opens the faucet wallet; default: FAUCET_MNEMONIC on the configured chain. */
  connect?: (env: Env) => Promise<Deployer>;
  /** Devnet only: the deployer mints a refill to the faucet; default: `faucet()` with the deployer. */
  refill?: (deployment: Deployment, to: string, usdc: bigint) => Promise<string>;
}

/** The deployer mints on the faucet's provider, so the faucet wallet sees the refill at once. */
const defaultRefill = async (deployment: Deployment, to: string, usdc: bigint, conn: Deployer) =>
  faucet(
    deployment,
    to,
    { usdc },
    await connectWallet(conn.env, conn.env.deployerMnemonic, conn.provider),
  );

/**
 * The faucet wallet for `deployment`. Refuses mainnet, a deployment of another network, and a
 * missing FAUCET_MNEMONIC (never falls back to the deployer key).
 */
export async function openFaucet(
  deployment: Deployment,
  env: Env = loadEnv(),
  deps: FaucetDeps = {},
): Promise<FaucetWallet> {
  assertTestNetwork(env.network);
  if (deployment.network !== env.network) {
    throw new Error(`the deployment is for ${deployment.network}, not ${env.network}`);
  }
  if (env.faucetMnemonic.length === 0) {
    throw new Error("no mnemonic: set FAUCET_MNEMONIC (just -f off-chain/Justfile keygen)");
  }
  const conn = await (deps.connect ?? ((e) => connectWallet(e, e.faucetMnemonic)))(env);
  const unit = deployment.principal.policyId + deployment.principal.assetName;
  const balance = async () => balanceOf(await conn.provider.fetchAddressUTxOs(conn.address), unit);
  const refill =
    deps.refill ?? ((d: Deployment, to: string, usdc: bigint) => defaultRefill(d, to, usdc, conn));

  return {
    address: conn.address,
    balance,
    async send(address, amounts) {
      assertTestNetwork(env.network);
      assertTestAddress(address);
      const lovelace = amounts.lovelace ?? 0n;
      if (amounts.usdc <= 0n && lovelace <= 0n) throw new Error("nothing to send");
      // Each send can cost about 1,000 ADA on a devnet: refill from Yaci first.
      await fundOnDevnet(conn);
      const have = await balance();
      if (amounts.usdc > have.usdc) {
        if (env.network !== "devnet" || env.deployerMnemonic.length === 0) {
          throw new Error("not enough tUSDC in the faucet wallet: run fund-faucet");
        }
        await refill(deployment, conn.address, DEVNET_USDC_REFILL);
      }
      if (
        lovelace > 0n &&
        env.network !== "devnet" &&
        have.lovelace < lovelace + FAUCET_FEE_RESERVE
      ) {
        throw new Error("not enough tADA in the faucet wallet");
      }
      // tADA and tUSDC go in separate outputs: the tADA one holds ADA only, so the wallet has
      // a collateral UTxO for its first script transaction (a token in the same output made
      // the app say "your wallet needs 5 ADA set aside").
      const built = await conn.builder.build(
        [
          ...(lovelace > 0n ? [output({ address, value: { lovelace }, label: "faucet-ada" })] : []),
          ...(amounts.usdc > 0n
            ? [output({ address, value: { [unit]: amounts.usdc }, label: "faucet-usdc" })]
            : []),
        ],
        { payer: conn.wallet },
      );
      return submit(conn, built);
    },
  };
}

/** The faucet wallet's address from FAUCET_MNEMONIC, without a chain. */
export async function faucetAddress(env: Env = loadEnv()): Promise<string> {
  if (env.faucetMnemonic.length === 0) throw new Error("no FAUCET_MNEMONIC: run keygen");
  const { MeshWallet } = await import("@meshsdk/core");
  const wallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: env.faucetMnemonic },
  });
  await wallet.init();
  return wallet.getChangeAddress();
}
