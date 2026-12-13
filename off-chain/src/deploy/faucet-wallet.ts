// Node-only faucet wallet (FAUCET_MNEMONIC): never mints, test networks only.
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

const defaultRefill = async (deployment: Deployment, to: string, usdc: bigint, conn: Deployer) =>
  faucet(
    deployment,
    to,
    { usdc },
    await connectWallet(conn.env, conn.env.deployerMnemonic, conn.provider),
  );

/** Refuses mainnet, another network's deployment, and a missing FAUCET_MNEMONIC. */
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
      // tADA in its own ADA-only output, so the wallet gets a collateral UTxO.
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
