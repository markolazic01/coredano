// Node-only command line for the Justfile: keygen, deploy, faucet.
import { readFileSync } from "node:fs";

import type { Deployment } from "../yieldloan/types.js";
import { deploy, deploymentPath } from "./deploy.js";
import { loadEnv } from "./env.js";
import { faucet } from "./faucet.js";
import { keygen } from "./keygen.js";

const print = (line: string) => process.stdout.write(`${line}\n`);

async function main([command = "", ...args]: string[]): Promise<void> {
  switch (command) {
    case "keygen":
      print(
        keygen() ? "wrote DEPLOYER_MNEMONIC to off-chain/.env" : "DEPLOYER_MNEMONIC already set",
      );
      return;
    case "deploy": {
      const network = args[0] === "preprod" ? "preprod" : "devnet";
      const deployment = await deploy(network);
      print(`deployed to ${deploymentPath(network)}: script ${deployment.yieldloan.scriptHash}`);
      return;
    }
    case "faucet": {
      const [address = "", usdc = "0", lovelace = "0"] = args;
      const { network } = loadEnv();
      const deployment = JSON.parse(readFileSync(deploymentPath(network), "utf8")) as Deployment;
      const extra = BigInt(lovelace) > 0n ? { lovelace: BigInt(lovelace) } : {};
      print(await faucet(deployment, address, { usdc: BigInt(usdc), ...extra }));
      return;
    }
    default:
      throw new Error(
        "usage: cli.ts keygen | deploy [devnet|preprod] | faucet <address> <usdc> [lovelace]",
      );
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
