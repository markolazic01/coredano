// The backend's own wallets on the SDK (INTERFACES.md 3.4, 3.6): connectWith wraps the SDK's
// provider, wallet and builders; walletFor caches a session per deployment; the price publisher
// and the keeper's withdraw sign with that session.
import { describe, expect, it } from "vitest";
import type { Deployment } from "../src/deployment.js";
import { connectWith, type BuiltTx, type SdkBuilders, type WalletSession } from "../src/sdk.js";
import { sdkPricePublisher, sdkWithdraw, walletFor, type Connect } from "../src/wallets.js";
import { LENDER, deployment, h } from "./fakes.js";

const ENV = {
  network: "devnet" as const,
  indexerUrl: "http://localhost:8080/api/v1",
  blockfrostProjectId: undefined,
};
const built = (cbor: string): BuiltTx => ({ cbor, positionId: "", validFrom: null, validTo: null });

/** A stand-in for the SDK module: records what each function was called with. */
function fakeSdk(opts: { collateral?: boolean; address?: string } = {}) {
  const calls: { fn: string; args: unknown[] }[] = [];
  const record =
    (fn: string, out: unknown) =>
    (...args: unknown[]) => {
      calls.push({ fn, args });
      return Promise.resolve(out);
    };
  const wallet = {
    getChangeAddress: () => Promise.resolve(opts.address ?? LENDER),
    getUtxos: () => Promise.resolve(["u1"]),
    getCollateral: () => Promise.resolve(opts.collateral === false ? [] : ["c1"]),
    signTx: record("signTx", "signed"),
    submitTx: record("submitTx", h("ab", 32)),
  };
  const module = {
    createProvider: (env: unknown) => {
      calls.push({ fn: "createProvider", args: [env] });
      return { provider: true };
    },
    walletFrom: record("walletFrom", wallet),
    buildWithdrawRewards: record("buildWithdrawRewards", built("w")),
    buildProposePrice: record("buildProposePrice", built("p")),
    buildApplyPrice: record("buildApplyPrice", built("a")),
  };
  return { module, calls };
}

describe("connectWith", () => {
  it("is null unless the SDK has the provider, the wallet and the three builders", () => {
    const { module } = fakeSdk();
    expect(connectWith(module, ENV)).not.toBeNull();
    for (const key of Object.keys(module)) {
      const partial = Object.fromEntries(Object.entries(module).filter(([k]) => k !== key));
      expect(connectWith(partial, ENV)).toBeNull();
    }
  });

  it("opens a wallet from the mnemonic, then builds with the SDK context, signs partially and submits", async () => {
    const { module, calls } = fakeSdk();
    const connect = connectWith(module, ENV);
    if (connect === null) throw new Error("no connect");
    const { builders, openWallet } = connect(deployment);
    const session = await openWallet("  word1 word2\nword3 ");
    expect(session.address).toBe(LENDER);
    expect(session.keyHash).toBe(h("11", 28));
    const txHash = await session.run((w) =>
      builders.withdrawRewards({ ...w, positionId: h("a1", 28) }),
    );
    expect(txHash).toBe(h("ab", 32));
    expect(calls.find((c) => c.fn === "createProvider")?.args[0]).toMatchObject({
      network: "devnet",
      indexerUrl: ENV.indexerUrl,
      blockfrostProjectId: "",
    });
    expect(calls.find((c) => c.fn === "walletFrom")?.args[0]).toEqual(["word1", "word2", "word3"]);
    const build = calls.find((c) => c.fn === "buildWithdrawRewards");
    expect(build?.args[0]).toMatchObject({
      deployment,
      network: "devnet",
      fetcher: { provider: true },
    });
    expect(build?.args[1]).toEqual({
      walletAddress: LENDER,
      walletUtxos: ["u1"],
      collateralUtxo: "c1",
      positionId: h("a1", 28),
    });
    expect(calls.find((c) => c.fn === "signTx")?.args).toEqual(["w", true]);
    expect(calls.find((c) => c.fn === "submitTx")?.args).toEqual(["signed"]);
  });

  it("refuses a wallet without a collateral UTxO (no-collateral-utxo)", async () => {
    const connect = connectWith(fakeSdk({ collateral: false }).module, ENV);
    const session = await connect?.(deployment).openWallet("w");
    await expect(session?.run(() => Promise.resolve(built("x")))).rejects.toThrow(
      "no-collateral-utxo",
    );
  });

  it("refuses a wallet whose address has no payment key", async () => {
    const connect = connectWith(fakeSdk({ address: "stake_test1nope" }).module, ENV);
    await expect(connect?.(deployment).openWallet("w")).rejects.toThrow(/no payment key/);
  });

  it("passes each builder its own arguments", async () => {
    const { module, calls } = fakeSdk();
    const connect = connectWith(module, ENV);
    const { builders, openWallet } =
      connect?.(deployment) ??
      (() => {
        throw new Error("none");
      })();
    const session = await openWallet("w");
    const record = { num: 1n, den: 2n, asOf: 3 };
    await session.run((w) => builders.proposePrice({ ...w, record, signers: ["k"] }));
    await session.run((w) => builders.applyPrice({ ...w, signers: ["k"] }));
    expect(calls.find((c) => c.fn === "buildProposePrice")?.args[1]).toMatchObject({
      record,
      signers: ["k"],
    });
    expect(calls.find((c) => c.fn === "buildApplyPrice")?.args[1]).toMatchObject({
      signers: ["k"],
    });
  });
});

function fakeConnect() {
  const opened: string[] = [];
  const ran: { name: string; input: unknown }[] = [];
  let fail = false;
  const session: WalletSession = {
    address: LENDER,
    keyHash: h("11", 28),
    run: async (build) => {
      const tx = await build({ walletAddress: LENDER, walletUtxos: [], collateralUtxo: null });
      return `${tx.cbor}-hash`;
    },
  };
  const builder =
    (name: string) =>
    (input: unknown): Promise<BuiltTx> => {
      ran.push({ name, input });
      return Promise.resolve(built(name));
    };
  const builders = {
    withdrawRewards: builder("withdraw"),
    proposePrice: builder("propose"),
    applyPrice: builder("apply"),
  } as SdkBuilders;
  const connect: Connect = (d) => ({
    builders,
    openWallet: (m) => {
      opened.push(`${d.deployedAt}/${m}`);
      return fail ? Promise.reject(new Error("bad mnemonic")) : Promise.resolve(session);
    },
  });
  return { connect, opened, ran, setFail: (v: boolean) => (fail = v) };
}

describe("walletFor", () => {
  it("opens one session per deployment and reuses it", async () => {
    const f = fakeConnect();
    let d: Deployment | null = deployment;
    const wallet = walletFor(f.connect, () => d, "m");
    await wallet();
    await wallet();
    expect(f.opened).toEqual([`${deployment.deployedAt}/m`]);
    d = { ...deployment, deployedAt: "2027-01-01T00:00:00Z" };
    await wallet();
    expect(f.opened).toHaveLength(2);
    d = null;
    await expect(wallet()).rejects.toThrow("not-deployed");
  });

  it("does not cache a failed open", async () => {
    const f = fakeConnect();
    const wallet = walletFor(f.connect, () => deployment, "m");
    f.setFail(true);
    await expect(wallet()).rejects.toThrow("bad mnemonic");
    f.setFail(false);
    await expect(wallet()).resolves.toBeDefined();
    expect(f.opened).toHaveLength(2);
  });
});

describe("sdkPricePublisher and sdkWithdraw", () => {
  it("SM-PR03 proposes and applies signed by the session's key as admin member", async () => {
    const f = fakeConnect();
    const publisher = sdkPricePublisher(walletFor(f.connect, () => deployment, "m"));
    const record = { num: 45n, den: 100n, asOf: 1000 };
    expect(await publisher.propose(record)).toBe("propose-hash");
    expect(await publisher.apply()).toBe("apply-hash");
    expect(f.ran.map((r) => r.name)).toEqual(["propose", "apply"]);
    expect(f.ran[0]?.input).toMatchObject({ record, signers: [h("11", 28)] });
    expect(f.ran[1]?.input).toMatchObject({ signers: [h("11", 28)] });
  });

  it("SM-S07 withdraws a position's rewards from the keeper wallet", async () => {
    const f = fakeConnect();
    const withdraw = sdkWithdraw(walletFor(f.connect, () => deployment, "m"));
    expect(await withdraw(h("a1", 28))).toBe("withdraw-hash");
    expect(f.ran[0]?.input).toMatchObject({ positionId: h("a1", 28), walletAddress: LENDER });
  });
});
