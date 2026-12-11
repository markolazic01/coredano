// Node-only: faucet(). Mints tUSDC under the deployer-signed policy straight
// to an address, with some lovelace from the deployer.
import { mint, output, type TxPart } from "@meshsdk/core";

import type { Deployment } from "../yieldloan/types.js";
import { connectDeployer, fundOnDevnet, submit, tusdcPolicy, type Deployer } from "./deploy.js";

export interface FaucetAmounts {
  /** tUSDC in base units (6 decimals). */
  usdc: bigint;
  /** Lovelace to send along; at least the output's minimum. */
  lovelace?: bigint;
}

export async function faucet(
  deployment: Deployment,
  address: string,
  amounts: FaucetAmounts,
  deployer?: Deployer,
): Promise<string> {
  if (amounts.usdc <= 0n && (amounts.lovelace ?? 0n) <= 0n) throw new Error("nothing to send");
  const from = deployer ?? (await connectDeployer());
  // Each send costs the deployer about 1,000 ADA on a devnet: refill it first.
  await fundOnDevnet(from);
  const { policyId, assetName } = deployment.principal;
  const policy = tusdcPolicy(from.keyHash);
  const parts: TxPart[] = [
    output({
      address,
      value: {
        ...(amounts.lovelace === undefined ? {} : { lovelace: amounts.lovelace }),
        ...(amounts.usdc > 0n ? { [policyId + assetName]: amounts.usdc } : {}),
      },
      label: "faucet",
    }),
  ];
  if (amounts.usdc > 0n) {
    parts.push(mint.native({ script: policy, assets: { [assetName]: amounts.usdc } }));
  }
  const built = await from.builder.build(parts, { payer: from.wallet });
  return submit(from, built);
}
