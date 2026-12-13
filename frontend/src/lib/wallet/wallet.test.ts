import type { UTxO } from "@meshsdk/common";
import { describe, expect, it, vi } from "vitest";
import { blockfrostUtxoFetcher } from "./blockfrostUtxos";
import {
  chainProbe,
  cip30Adapters,
  type BrowserWalletLike,
  type Cip30Module,
} from "./cip30";
import { demoAdapters, parseDemoSeeds, type MeshWalletModule } from "./demo";
import { pickCollateral, WalletError } from "./types";

const utxo = (lovelace: bigint, token = false): UTxO => ({
  input: { txHash: "aa", outputIndex: 0 },
  output: {
    address: "addr_test1",
    amount: [
      { unit: "lovelace", quantity: lovelace.toString() },
      ...(token ? [{ unit: "abc", quantity: "1" }] : []),
    ],
  },
});

function browserWallet(
  overrides: Partial<BrowserWalletLike> = {},
): BrowserWalletLike {
  return {
    getChangeAddress: () => Promise.resolve("addr_test1change"),
    getRewardAddresses: () => Promise.resolve(["stake_test1me"]),
    getNetworkId: () => Promise.resolve(0),
    getUtxos: () => Promise.resolve([utxo(10_000_000n)]),
    getCollateral: () => Promise.resolve([]),
    signTx: (tx) => Promise.resolve(`${tx}signed`),
    ...overrides,
  };
}

function cip30Module(
  wallet: BrowserWalletLike,
  enable?: () => Promise<BrowserWalletLike>,
) {
  const mod: Cip30Module = {
    BrowserWallet: {
      getAvailableWallets: () =>
        Promise.resolve([{ id: "eternl", name: "Eternl", icon: "data:," }]),
      enable: enable ?? (() => Promise.resolve(wallet)),
    },
  };
  return () => Promise.resolve(mod);
}

const WORDS = Array.from({ length: 24 }, (_, i) => `word${String(i)}`).join(
  " ",
);

describe("collateral and balance helpers", () => {
  it("picks an ADA-only UTxO of at least 5 ADA", () => {
    const good = utxo(6_000_000n);
    expect(
      pickCollateral([utxo(9_000_000n, true), utxo(2_000_000n), good]),
    ).toBe(good);
  });

  it("picks the smallest such UTxO, never the wallet's main ADA (EC-03 regression)", () => {
    const main = utxo(397_340_000_000n);
    const small = utxo(20_000_000n);
    expect(pickCollateral([main, utxo(9_000_000n, true), small])).toBe(small);
    expect(pickCollateral([small, main])).toBe(small);
  });

  it("finds no collateral when every UTxO carries tokens or is too small", () => {
    expect(
      pickCollateral([utxo(9_000_000n, true), utxo(4_999_999n)]),
    ).toBeUndefined();
  });
});

describe("CIP-30 adapters", () => {
  it("lists installed wallets and connects one", async () => {
    const [eternl] = await cip30Adapters(
      "preprod",
      cip30Module(browserWallet()),
    );
    expect(eternl?.name).toBe("Eternl");
    const w = await eternl?.connect();
    expect(w?.address).toBe("addr_test1change");
    expect(w?.stakeAddress).toBe("stake_test1me");
    expect(await w?.signTx("84")).toBe("84signed");
    expect((await w?.getUtxos())?.length).toBe(1);
  });

  it("uses the wallet's collateral, else picks one", async () => {
    const set = utxo(5_000_000n);
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(
        browserWallet({ getCollateral: () => Promise.resolve([set]) }),
      ),
    );
    expect(await (await a?.connect())?.getCollateral()).toBe(set);
    const [b] = await cip30Adapters("preprod", cip30Module(browserWallet()));
    expect(await (await b?.connect())?.getCollateral()).toBeDefined();
  });

  it("rejects a mainnet wallet", async () => {
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(browserWallet({ getNetworkId: () => Promise.resolve(1) })),
    );
    await expect(a?.connect()).rejects.toMatchObject({ code: "wrong-network" });
  });

  it("reports a refused connection", async () => {
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(browserWallet(), () => Promise.reject(new Error("no"))),
    );
    await expect(a?.connect()).rejects.toMatchObject({ code: "refused" });
  });

  it("asks for a partial signature and the whole transaction back", async () => {
    // A Create registers the position's stake script: a certificate no wallet key signs.
    const signTx = vi.fn((tx: string) => Promise.resolve(`${tx}signed`));
    const [a] = await cip30Adapters(
      "preview",
      cip30Module(browserWallet({ signTx })),
    );
    const w = await a?.connect();
    await expect(w?.signTx("84")).resolves.toBe("84signed");
    expect(signTx).toHaveBeenCalledWith("84", true, true);
  });

  describe("a wallet on the other testnet (preview and preprod share network id 0)", () => {
    const connectWith = async (
      probe: (txHash: string) => Promise<boolean | null>,
      wallet = browserWallet(),
    ) => {
      const [a] = await cip30Adapters("preview", cip30Module(wallet), probe);
      return a?.connect();
    };

    it("is on another network when the chain knows none of its coins", async () => {
      const w = await connectWith(() => Promise.resolve(false));
      await expect(w?.check?.()).resolves.toMatchObject({ networkOk: false });
    });

    it("is fine once the chain knows one of its coins, and is not asked again", async () => {
      const probe = vi.fn(() => Promise.resolve(true));
      const w = await connectWith(probe);
      await expect(w?.check?.()).resolves.toMatchObject({ networkOk: true });
      await expect(w?.check?.()).resolves.toMatchObject({ networkOk: true });
      expect(probe).toHaveBeenCalledTimes(1);
    });

    it("recovers when the wallet is switched to the app's network", async () => {
      let known = false;
      const w = await connectWith(() => Promise.resolve(known));
      await expect(w?.check?.()).resolves.toMatchObject({ networkOk: false });
      known = true;
      await expect(w?.check?.()).resolves.toMatchObject({ networkOk: true });
    });

    it("gives the benefit of the doubt when the chain cannot tell or fails", async () => {
      const unsure = await connectWith(() => Promise.resolve(null));
      await expect(unsure?.check?.()).resolves.toMatchObject({
        networkOk: true,
      });
      const failing = await connectWith(() =>
        Promise.reject(new Error("down")),
      );
      await expect(failing?.check?.()).resolves.toMatchObject({
        networkOk: true,
      });
    });

    it("says nothing about an empty wallet, or one that will not list its coins", async () => {
      const probe = vi.fn(() => Promise.resolve(false));
      const empty = await connectWith(
        probe,
        browserWallet({ getUtxos: () => Promise.resolve([]) }),
      );
      await expect(empty?.check?.()).resolves.toMatchObject({
        networkOk: true,
      });
      const silent = await connectWith(
        probe,
        browserWallet({ getUtxos: () => Promise.reject(new Error("no")) }),
      );
      await expect(silent?.check?.()).resolves.toMatchObject({
        networkOk: true,
      });
      expect(probe).not.toHaveBeenCalled();
    });

    it("chainProbe reads the backend's tx-status answer", async () => {
      const answer = (status: number, body: unknown) =>
        vi.fn(() =>
          Promise.resolve(new Response(JSON.stringify(body), { status })),
        );
      const yes = answer(200, { confirmed: true });
      await expect(chainProbe("/api/chain", yes)("ab")).resolves.toBe(true);
      expect(yes).toHaveBeenCalledWith("/api/chain/tx-status/ab");
      await expect(
        chainProbe("/api/chain", answer(200, { confirmed: false }))("ab"),
      ).resolves.toBe(false);
      await expect(
        chainProbe("/api/chain", answer(503, {}))("ab"),
      ).resolves.toBeNull();
      await expect(
        chainProbe("/api/chain", answer(200, {}))("ab"),
      ).resolves.toBeNull();
    });
  });

  it("maps a CIP-30 decline (code 2) to sign-declined", async () => {
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(
        browserWallet({
          signTx: () =>
            Promise.reject(
              // CIP-30 TxSignError shape: { code, info }
              Object.assign(new Error("TxSignError"), {
                code: 2,
                info: "user declined",
              }),
            ),
        }),
      ),
    );
    const w = await a?.connect();
    await expect(w?.signTx("84")).rejects.toMatchObject({
      code: "sign-declined",
    });
  });

  it("keeps other signing failures as unknown", async () => {
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(
        browserWallet({ signTx: () => Promise.reject(new Error("bad cbor")) }),
      ),
    );
    const w = await a?.connect();
    await expect(w?.signTx("84")).rejects.toMatchObject({ code: "unknown" });
  });
});

describe("demo wallets", () => {
  const meshModule = (
    sign = vi.fn((tx: string) => Promise.resolve(`${tx}+demo`)),
  ) => {
    class FakeMeshWallet {
      getChangeAddress = () => Promise.resolve("addr_test1demo");
      getRewardAddresses = () => Promise.resolve(["stake_test1demo"]);
      signTx = sign;
    }
    const mod: MeshWalletModule = { MeshWallet: FakeMeshWallet };
    return () => Promise.resolve(mod);
  };
  const seeds = [{ label: "Alice (lender)", words: WORDS.split(" ") }];
  const fetchUtxos = () => Promise.resolve([utxo(20_000_000n)]);

  it("exist only on the devnet", () => {
    expect(demoAdapters({ network: "preprod", seeds, fetchUtxos })).toEqual([]);
    expect(demoAdapters({ network: "devnet", seeds, fetchUtxos })).toHaveLength(
      1,
    );
  });

  it("connect, read UTxOs through the injected fetcher and sign", async () => {
    const [alice] = demoAdapters({
      network: "devnet",
      seeds,
      fetchUtxos,
      load: meshModule(),
    });
    const w = await alice?.connect();
    expect(w?.kind).toBe("demo");
    expect(w?.address).toBe("addr_test1demo");
    expect(await w?.getCollateral()).toBeDefined();
    expect(await w?.getUtxos()).toHaveLength(1);
    expect(await w?.signTx("84")).toBe("84+demo");
  });

  it("wrap signing failures", async () => {
    const [alice] = demoAdapters({
      network: "devnet",
      seeds,
      fetchUtxos,
      load: meshModule(vi.fn(() => Promise.reject(new Error("x")))),
    });
    const w = await alice?.connect();
    await expect(w?.signTx("84")).rejects.toBeInstanceOf(WalletError);
  });

  it("parse seeds from the env and drop malformed ones", () => {
    const raw = JSON.stringify([
      { label: "Alice", words: WORDS },
      { label: "Short", words: "a b c" },
      { label: 3, words: WORDS },
      null,
    ]);
    expect(parseDemoSeeds(raw)).toEqual([
      { label: "Alice", words: WORDS.split(" ") },
    ]);
    expect(parseDemoSeeds(undefined)).toEqual([]);
    expect(parseDemoSeeds("not json")).toEqual([]);
    expect(parseDemoSeeds("{}")).toEqual([]);
  });
});

describe("Blockfrost UTxO fetcher", () => {
  const row = (i: number) => ({
    tx_hash: `tx${String(i)}`,
    output_index: 0,
    address: "addr_test1",
    amount: [{ unit: "lovelace", quantity: "1000000" }],
    inline_datum: i === 0 ? "d87980" : null,
    data_hash: null,
    reference_script_hash: null,
  });

  it("pages until a short page and maps to Mesh UTxOs", async () => {
    const fetchFn = vi.fn((url: string) => {
      const page = Number(new URL(url).searchParams.get("page"));
      const rows =
        page === 1 ? Array.from({ length: 100 }, (_, i) => row(i)) : [row(100)];
      return Promise.resolve(Response.json(rows));
    });
    const utxos = await blockfrostUtxoFetcher(
      "http://yaci/api/v1/",
      fetchFn,
    )("addr_test1");
    expect(utxos).toHaveLength(101);
    expect(utxos[0]?.output.plutusData).toBe("d87980");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("treats 404 as an empty address", async () => {
    const fetchFn = () => Promise.resolve(new Response(null, { status: 404 }));
    expect(await blockfrostUtxoFetcher("http://yaci", fetchFn)("addr")).toEqual(
      [],
    );
  });

  it("fails on other HTTP errors", async () => {
    const fetchFn = () => Promise.resolve(new Response(null, { status: 500 }));
    await expect(
      blockfrostUtxoFetcher("http://yaci", fetchFn)("addr"),
    ).rejects.toThrow("HTTP 500");
  });
});

describe("CIP-30 re-checks after connect (WAL-1, WAL-2, WAL-4)", () => {
  it("check re-reads the account and the network", async () => {
    let address = "addr_test1change";
    let net = 0;
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(
        browserWallet({
          getChangeAddress: () => Promise.resolve(address),
          getNetworkId: () => Promise.resolve(net),
        }),
      ),
    );
    const w = await a?.connect();
    expect(await w?.check?.()).toEqual({
      address,
      stakeAddress: "stake_test1me",
      networkOk: true,
    });
    address = "addr_test1other";
    net = 1;
    expect(await w?.check?.()).toEqual({
      address: "addr_test1other",
      stakeAddress: "stake_test1me",
      networkOk: false,
    });
  });

  it("a wallet that stops answering is locked", async () => {
    let fail = false;
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(
        browserWallet({
          getNetworkId: () =>
            fail ? Promise.reject(new Error("locked")) : Promise.resolve(0),
        }),
      ),
    );
    const w = await a?.connect();
    fail = true;
    await expect(w?.check?.()).rejects.toMatchObject({ code: "locked" });
  });

  it("a failure right after enable is 'locked', not a generic error", async () => {
    const [a] = await cip30Adapters(
      "preprod",
      cip30Module(
        browserWallet({
          getRewardAddresses: () => Promise.reject(new Error("x")),
        }),
      ),
    );
    await expect(a?.connect()).rejects.toMatchObject({ code: "locked" });
  });

  it("isEnabled asks the injected CIP-30 API; false when it is missing", async () => {
    const [a] = await cip30Adapters("preprod", cip30Module(browserWallet()));
    expect(await a?.isEnabled?.()).toBe(false);
    (globalThis as { cardano?: unknown }).cardano = {
      eternl: { isEnabled: () => Promise.resolve(true) },
    };
    expect(await a?.isEnabled?.()).toBe(true);
    delete (globalThis as { cardano?: unknown }).cardano;
  });
});
