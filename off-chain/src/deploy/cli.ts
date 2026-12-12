// Node-only command line for the Justfile: keygen, deploy, faucet, price.
import { readFileSync } from "node:fs";

import { nowOf } from "../yieldloan/chain.js";
import { recordFromUsd } from "../yieldloan/updater.js";
import type { Deployment, Network } from "../yieldloan/types.js";
import { confirmed, deploy, deploymentPath, describeError, TUSDC } from "./deploy.js";
import { createProvider, loadEnv, walletFrom, type Env } from "./env.js";
import { faucet } from "./faucet.js";
import { assertTestNetwork, faucetAddress } from "./faucet-wallet.js";
import { keygen } from "./keygen.js";
import { fetchAdaUsd, updatePriceOnce } from "./price.js";

const print = (line: string) => process.stdout.write(`${line}\n`);

const NETWORKS: Network[] = ["devnet", "preview", "preprod"];

export function networkArg(arg: string | undefined, fallback: Network): Network {
  if (arg === undefined || arg === "") return fallback;
  const found = NETWORKS.find((n) => n === arg);
  if (found === undefined)
    throw new Error(`network must be devnet, preview or preprod, not ${arg}`);
  return found;
}

/** The ADA price in USD: PRICE_FIXED_USD, else the median of the sources. */
async function adaUsd(env: Env): Promise<number> {
  if (env.priceFixedUsd !== null) return env.priceFixedUsd;
  const usd = await fetchAdaUsd(env.priceSources);
  if (usd === null) throw new Error("fewer than two price sources answered: set PRICE_FIXED_USD");
  return usd;
}

/** What `deploy` and `fund-faucet` give the faucet wallet, in whole tUSDC. */
const FAUCET_PREFUND_USDC = "1000000";
const wholeUsdc = (whole: string): bigint => BigInt(whole) * 10n ** BigInt(TUSDC.decimals);

const readDeployment = (network: Network): Deployment =>
  JSON.parse(readFileSync(deploymentPath(network), "utf8")) as Deployment;

async function main([command = "", ...args]: string[]): Promise<void> {
  const env = loadEnv();
  switch (command) {
    case "keygen":
      {
        const written = keygen();
        print(
          written.length > 0
            ? `wrote ${written.join(" and ")} to off-chain/.env`
            : "DEPLOYER_MNEMONIC, PRICE_SIGNER_MNEMONIC and FAUCET_MNEMONIC already set",
        );
      }
      return;
    case "deploy": {
      const network = networkArg(args[0], env.network);
      const price = recordFromUsd(await adaUsd(env), TUSDC.decimals, Date.now() - 30_000);
      const admin =
        env.adminMembers.length > 0
          ? { members: env.adminMembers, threshold: env.adminThreshold }
          : undefined;
      const deployment = await deploy(network, {
        env,
        price,
        ...(admin === undefined ? {} : { admin }),
      });
      print(`deployed to ${deploymentPath(network)}: loan ${deployment.loan.scriptHash}`);
      // The test-funds faucet starts with tUSDC: it never mints (README, Test funds).
      if (env.faucetMnemonic.length > 0) {
        const to = await faucetAddress(env);
        await faucet(deployment, to, { usdc: wholeUsdc(FAUCET_PREFUND_USDC) });
        print(`faucet ${to} funded with ${FAUCET_PREFUND_USDC} tUSDC`);
      }
      return;
    }
    case "faucet-address":
      print(await faucetAddress(env));
      return;
    case "fund-faucet": {
      // The deployer mints tUSDC (whole units) and sends optional tADA to the faucet wallet.
      assertTestNetwork(env.network);
      const [usdc = FAUCET_PREFUND_USDC, ada = "0"] = args;
      const to = await faucetAddress(env);
      const lovelace = BigInt(ada) * 1_000_000n;
      print(
        await faucet(readDeployment(env.network), to, {
          usdc: wholeUsdc(usdc),
          ...(lovelace > 0n ? { lovelace } : {}),
        }),
      );
      return;
    }
    case "faucet": {
      const [address = "", usdc = "0", lovelace = "0"] = args;
      const extra = BigInt(lovelace) > 0n ? { lovelace: BigInt(lovelace) } : {};
      print(await faucet(readDeployment(env.network), address, { usdc: BigInt(usdc), ...extra }));
      return;
    }
    case "price": {
      // One updater round; run it from cron or a loop (`watch -n 60`).
      const provider = createProvider(env);
      const wallet = await walletFrom(env.priceSignerMnemonic, provider);
      const ctx = {
        deployment: readDeployment(env.network),
        fetcher: provider,
        network: env.network,
      };
      const result = await updatePriceOnce({
        ctx,
        wallet,
        decimals: TUSDC.decimals,
        quote: () => adaUsd(env).catch(() => null),
        submit: async (tx) => {
          const signed = await wallet.signTx(tx.cbor, true);
          const hash = await provider.submitTx(signed);
          await confirmed(provider, hash);
          return hash;
        },
      });
      const hash = result.txHash === undefined ? "" : ` ${result.txHash}`;
      print(`price: ${result.action}${hash} at ${new Date(nowOf(ctx)).toISOString()}`);
      return;
    }
    default:
      throw new Error(
        "usage: cli.ts keygen | deploy [devnet|preview|preprod] | faucet <address> <usdc> [lovelace] | faucet-address | fund-faucet [usdc] [ada] | price",
      );
  }
}

if (process.argv[1]?.endsWith("cli.ts") === true) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${describeError(error)}\n`);
    process.exitCode = 1;
  });
}
