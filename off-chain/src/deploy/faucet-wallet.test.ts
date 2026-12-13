import { describe, expect, it, vi } from "vitest";

import { addresses, deployment } from "../yieldloan/test/fixtures.js";
import type { Deployer } from "./deploy.js";
import type { Env } from "./env.js";
import {
  assertTestAddress,
  assertTestNetwork,
  balanceOf,
  DEVNET_USDC_REFILL,
  openFaucet,
} from "./faucet-wallet.js";

const UNIT = deployment.principal.policyId + deployment.principal.assetName;
const MAINNET =
  "addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x";
const SCRIPT_TEST = deployment.loan.address;

const envOf = (keys: Partial<Env> = {}): Env => ({
  network: "devnet",
  indexerUrl: "http://localhost",
  blockfrostProjectId: "",
  yaciAdminUrl: "",
  deployerMnemonic: ["d"],
  priceSignerMnemonic: [],
  faucetMnemonic: ["f"],
  priceFixedUsd: null,
  priceSources: [],
  adminMembers: [],
  adminThreshold: 1,
  ...keys,
});

const utxo = (lovelace: bigint, usdc = 0n) => ({
  input: { txHash: "00".repeat(32), outputIndex: 0 },
  output: {
    address: "addr_test1",
    amount: [
      { unit: "lovelace", quantity: lovelace.toString() },
      ...(usdc > 0n ? [{ unit: UNIT, quantity: usdc.toString() }] : []),
    ],
  },
});

/** A faucet connection whose builder records its parts and whose submit "lands" at once. */
function fakeConn(env: Env, balance: { lovelace: bigint; usdc: bigint }) {
  const build = vi.fn((parts: unknown[]) =>
    Promise.resolve({
      txHash: "ab".repeat(32),
      parts,
      sign: () => Promise.resolve(),
      submit: () => Promise.resolve(),
    }),
  );
  const provider = {
    fetchAddressUTxOs: vi.fn(() => Promise.resolve([utxo(balance.lovelace, balance.usdc)])),
    fetchUTxOs: vi.fn(() => Promise.resolve([utxo(1n)])),
  };
  const conn = {
    env,
    provider,
    wallet: {},
    address: "addr_test1faucet",
    keyHash: "cd".repeat(28),
    builder: { build },
    network: "preprod",
  } as unknown as Deployer;
  return { conn, build };
}

const devnetDeployment = deployment;
const preprodDeployment = { ...deployment, network: "preprod" as const };

describe("assertTestNetwork (FAU-NET)", () => {
  it("passes on devnet, preview and preprod", () => {
    for (const n of ["devnet", "preview", "preprod"])
      expect(() => {
        assertTestNetwork(n);
      }).not.toThrow();
  });
  it("fails on mainnet and anything else", () => {
    expect(() => {
      assertTestNetwork("mainnet");
    }).toThrow("only on devnet, preview and preprod");
    expect(() => {
      assertTestNetwork("");
    }).toThrow();
  });
});

describe("assertTestAddress (FAU-ADDR)", () => {
  it("passes for a test-network key address", () => {
    expect(() => {
      assertTestAddress(addresses.borrower);
    }).not.toThrow();
  });
  it("fails for a mainnet address, a script address and garbage", () => {
    expect(() => {
      assertTestAddress(MAINNET);
    }).toThrow("not a test-network payment address");
    expect(() => {
      assertTestAddress(SCRIPT_TEST);
    }).toThrow("not a test-network payment address");
    expect(() => {
      assertTestAddress("addr_test1nope");
    }).toThrow("not a test-network payment address");
  });
});

describe("balanceOf", () => {
  it("sums lovelace and the principal unit only", () => {
    expect(balanceOf([utxo(5n, 7n), utxo(3n)] as never, UNIT)).toEqual({ lovelace: 8n, usdc: 7n });
  });
});

describe("openFaucet", () => {
  it("FAU-NET fails: refuses mainnet before it opens any wallet", async () => {
    const connect = vi.fn();
    const env = { ...envOf(), network: "mainnet" } as unknown as Env;
    await expect(openFaucet(devnetDeployment, env, { connect })).rejects.toThrow("not mainnet");
    expect(connect).not.toHaveBeenCalled();
  });

  it("fails without FAUCET_MNEMONIC (never falls back to the deployer)", async () => {
    const connect = vi.fn();
    await expect(
      openFaucet(devnetDeployment, envOf({ faucetMnemonic: [] }), { connect }),
    ).rejects.toThrow("no mnemonic");
    expect(connect).not.toHaveBeenCalled();
  });

  it("fails for a deployment of another network", async () => {
    await expect(openFaucet(preprodDeployment, envOf(), { connect: vi.fn() })).rejects.toThrow(
      "the deployment is for preprod",
    );
  });

  it("passes: sends tUSDC from its own balance, without minting", async () => {
    const env = envOf({ network: "preprod" });
    const { conn, build } = fakeConn(env, { lovelace: 10_000_000n, usdc: 900_000_000n });
    const refill = vi.fn();
    const f = await openFaucet(preprodDeployment, env, {
      connect: () => Promise.resolve(conn),
      refill,
    });
    expect(await f.send(addresses.borrower, { usdc: 500_000_000n })).toBe("ab".repeat(32));
    expect(refill).not.toHaveBeenCalled();
    const parts = JSON.stringify(build.mock.calls[0]?.[0], (_k, v: unknown) =>
      typeof v === "bigint" ? v.toString() : v,
    );
    expect(parts).toContain(`"${deployment.principal.assetName}":"500000000"`);
    expect(parts).not.toContain("mint");
  });

  it("FAU-COLL: tADA arrives in its own ADA-only output, so the wallet has collateral", async () => {
    const env = envOf({ network: "preprod" });
    const { conn, build } = fakeConn(env, { lovelace: 10n ** 12n, usdc: 900_000_000n });
    const f = await openFaucet(preprodDeployment, env, { connect: () => Promise.resolve(conn) });
    await f.send(addresses.borrower, { usdc: 500_000_000n, lovelace: 50_000_000n });
    const parts = (build.mock.calls[0]?.[0] ?? []) as {
      output: { amount: { coin?: string; multiasset?: unknown } };
    }[];
    expect(parts).toHaveLength(2);
    expect(parts[0]?.output.amount).toEqual({ coin: "50000000" });
    expect(parts[1]?.output.amount.coin).toBeUndefined();
    expect(parts[1]?.output.amount.multiasset).toBeDefined();
  });

  it("fails on a testnet when the wallet holds too little tUSDC or tADA", async () => {
    const env = envOf({ network: "preprod" });
    const { conn } = fakeConn(env, { lovelace: 10_000_000n, usdc: 1n });
    const f = await openFaucet(preprodDeployment, env, { connect: () => Promise.resolve(conn) });
    await expect(f.send(addresses.borrower, { usdc: 2n })).rejects.toThrow("not enough tUSDC");
    await expect(f.send(addresses.borrower, { usdc: 0n, lovelace: 50_000_000n })).rejects.toThrow(
      "not enough tADA",
    );
  });

  it("FAU-ADDR fails: refuses a mainnet recipient and an empty send", async () => {
    const env = envOf({ network: "preprod" });
    const { conn, build } = fakeConn(env, { lovelace: 10n ** 12n, usdc: 10n ** 12n });
    const f = await openFaucet(preprodDeployment, env, { connect: () => Promise.resolve(conn) });
    await expect(f.send(MAINNET, { usdc: 1n })).rejects.toThrow("not a test-network");
    await expect(f.send(addresses.borrower, { usdc: 0n })).rejects.toThrow("nothing to send");
    expect(build).not.toHaveBeenCalled();
  });

  it("on the devnet, an empty faucet is refilled by the deployer first", async () => {
    const env = envOf();
    const { conn } = fakeConn(env, { lovelace: 10n ** 13n, usdc: 0n });
    const refill = vi.fn(() => Promise.resolve("cc".repeat(32)));
    const f = await openFaucet(devnetDeployment, env, {
      connect: () => Promise.resolve(conn),
      refill,
    });
    await f.send(addresses.borrower, { usdc: 500n, lovelace: 1_000_000_000n });
    expect(refill).toHaveBeenCalledWith(devnetDeployment, "addr_test1faucet", DEVNET_USDC_REFILL);
  });

  it("on the devnet without a deployer key, an empty faucet says so", async () => {
    const env = envOf({ deployerMnemonic: [] });
    const { conn } = fakeConn(env, { lovelace: 10n ** 13n, usdc: 0n });
    const f = await openFaucet(devnetDeployment, env, { connect: () => Promise.resolve(conn) });
    await expect(f.send(addresses.borrower, { usdc: 1n })).rejects.toThrow("not enough tUSDC");
  });

  it("reports its balance", async () => {
    const env = envOf();
    const { conn } = fakeConn(env, { lovelace: 4n, usdc: 9n });
    const f = await openFaucet(devnetDeployment, env, { connect: () => Promise.resolve(conn) });
    expect(await f.balance()).toEqual({ lovelace: 4n, usdc: 9n });
    expect(f.address).toBe("addr_test1faucet");
  });
});
