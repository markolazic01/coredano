import { describe, expect, it, vi } from "vitest";

import { addresses, deployment } from "../yieldloan/test/fixtures.js";
import { DEVNET_LOW_WATER_LOVELACE, fundOnDevnet, isRegistered, type Deployer } from "./deploy.js";
import { faucet } from "./faucet.js";

const coins = (lovelace: bigint) => ({
  input: { txHash: "00".repeat(32), outputIndex: 0 },
  output: { address: "addr_test1", amount: [{ unit: "lovelace", quantity: lovelace.toString() }] },
});

/** A devnet provider whose balance grows by one UTxO after a top-up. */
function devnetProvider(balance: bigint, fundsArrive = true) {
  let utxos = [coins(balance)];
  return {
    fetchAddressUTxOs: vi.fn(() => Promise.resolve(utxos)),
    addressTopup: vi.fn(() => {
      if (fundsArrive) utxos = [...utxos, coins(20_000_000_000n)];
      return Promise.resolve();
    }),
  };
}

const deployerWith = (provider: object, network: "devnet" | "preprod" = "devnet") =>
  ({ env: { network }, provider, address: "addr_test1" }) as unknown as Deployer;

// FAU-2: the faucet used to drain the deployer, funded only once at deploy.
describe("fundOnDevnet", () => {
  it("tops the deployer up when it is below the low-water mark", async () => {
    const provider = devnetProvider(DEVNET_LOW_WATER_LOVELACE - 1n);
    await fundOnDevnet(deployerWith(provider), 0);
    expect(provider.addressTopup).toHaveBeenCalledOnce();
  });

  it("leaves a deployer at the low-water mark alone", async () => {
    const provider = devnetProvider(DEVNET_LOW_WATER_LOVELACE);
    await fundOnDevnet(deployerWith(provider), 0);
    expect(provider.addressTopup).not.toHaveBeenCalled();
  });

  it("never tops up on preprod", async () => {
    const provider = devnetProvider(0n);
    await fundOnDevnet(deployerWith(provider, "preprod"), 0);
    expect(provider.addressTopup).not.toHaveBeenCalled();
  });

  it("fails when the top-up never arrives", async () => {
    const provider = devnetProvider(0n, false);
    await expect(fundOnDevnet(deployerWith(provider), 0)).rejects.toThrow("did not fund");
  });
});

describe("faucet", () => {
  it("refills a low devnet deployer before it builds", async () => {
    const provider = devnetProvider(0n);
    const build = vi.fn(() => Promise.reject(new Error("stop after the top-up")));
    const deployer = {
      ...deployerWith(provider),
      keyHash: "ab".repeat(28),
      builder: { build },
    } as unknown as Deployer;
    await expect(faucet(deployment, addresses.borrower, { usdc: 1n }, deployer)).rejects.toThrow(
      "stop after the top-up",
    );
    expect(provider.addressTopup).toHaveBeenCalledOnce();
    expect(provider.addressTopup.mock.invocationCallOrder[0]).toBeLessThan(
      build.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("refuses to send nothing", async () => {
    await expect(faucet(deployment, "addr_test1", { usdc: 0n })).rejects.toThrow("nothing");
  });
});

// A redeploy with the same admin members reuses the registered admin credential.
describe("isRegistered", () => {
  it("true for an active account", async () => {
    const provider = { fetchAccountInfo: vi.fn(() => Promise.resolve({ active: true })) };
    expect(await isRegistered(provider as never, "stake_test1x")).toBe(true);
  });

  it("false for an inactive or unknown account", async () => {
    const inactive = { fetchAccountInfo: vi.fn(() => Promise.resolve({ active: false })) };
    expect(await isRegistered(inactive as never, "stake_test1x")).toBe(false);
    const unknown = { fetchAccountInfo: vi.fn(() => Promise.reject(new Error("404"))) };
    expect(await isRegistered(unknown as never, "stake_test1x")).toBe(false);
  });
});
