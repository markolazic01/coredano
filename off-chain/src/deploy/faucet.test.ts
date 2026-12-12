import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { addresses, deployment } from "../yieldloan/test/fixtures.js";
import {
  DEVNET_LOW_WATER_LOVELACE,
  deploymentPath,
  fundOnDevnet,
  isRegistered,
  knownRegistered,
  withRegistration,
  type Deployer,
} from "./deploy.js";
import { ROOT_DIR } from "./env.js";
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

// Yaci Store answers every stake address and MeshJS reports it active: a fresh devnet deploy
// skipped the admin registration and its first withdrawal failed (ConwayWithdrawalsMissingAccounts).
describe("knownRegistered", () => {
  const active = { fetchAccountInfo: vi.fn(() => Promise.resolve({ active: true })) };
  it("passes: off the devnet, the provider's answer stands", async () => {
    const env = { network: "preprod" } as never;
    expect(await knownRegistered({ env, provider: active as never }, "stake_test1x")).toBe(true);
  });

  it("regression: on the devnet an account the provider calls active is not taken as registered", async () => {
    const env = { network: "devnet" } as never;
    expect(await knownRegistered({ env, provider: active as never }, "stake_test1x")).toBe(false);
  });
});

describe("withRegistration", () => {
  const refusedRegistered = new Error("the ledger refused the transaction", {
    cause: { message: "ConwayDelegFailure (StakeKeyRegisteredDELEG (ScriptHashObj ...))" },
  });

  it("passes: registers when the account is not known to be registered", async () => {
    const attempt = vi.fn((register: boolean) => Promise.resolve(register));
    expect(await withRegistration(false, attempt)).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it("passes: a node refusal saying it is registered after all rebuilds once without the certificate", async () => {
    const attempt = vi.fn((register: boolean) =>
      register ? Promise.reject(refusedRegistered) : Promise.resolve("no cert"),
    );
    expect(await withRegistration(false, attempt)).toBe("no cert");
    expect(attempt.mock.calls).toEqual([[true], [false]]);
  });

  it("fails: any other refusal, or a refusal when it was already known registered, is thrown as is", async () => {
    const other = new Error("refused", { cause: { message: "ValueNotConservedUTxO" } });
    const failing = vi.fn(() => Promise.reject(other));
    await expect(withRegistration(false, failing)).rejects.toBe(other);
    expect(failing).toHaveBeenCalledTimes(1);
    const known = vi.fn(() => Promise.reject(refusedRegistered));
    await expect(withRegistration(true, known)).rejects.toBe(refusedRegistered);
    expect(known.mock.calls).toEqual([[false]]);
  });
});

describe("deploymentPath", () => {
  it("DM-IR-1 passes: DEPLOYMENT_FILE names another file under the repo root; blank keeps deployments/<network>.json", () => {
    expect(deploymentPath("devnet", {})).toBe(resolve(ROOT_DIR, "deployments", "devnet.json"));
    expect(deploymentPath("preprod", { DEPLOYMENT_FILE: " " })).toBe(
      resolve(ROOT_DIR, "deployments", "preprod.json"),
    );
    expect(deploymentPath("devnet", { DEPLOYMENT_FILE: "deployments/devnet-v1.json" })).toBe(
      resolve(ROOT_DIR, "deployments", "devnet-v1.json"),
    );
  });

  it("DM-IR-1 fails: a DEPLOYMENT_FILE that is not a .json file is refused", () => {
    expect(() => deploymentPath("devnet", { DEPLOYMENT_FILE: "deployments/devnet" })).toThrow(
      "DEPLOYMENT_FILE must name a .json file",
    );
  });
});
